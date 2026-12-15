"""Payment provider abstraction (mock and YooKassa)."""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.errors import APIError
from app.models import Order, Ticket, TicketType
from app.models.enums import OrderStatus, PaymentProvider, TicketStatus
from app.services.notifications import send_order_paid_notifications
from app.services.time import utcnow


@dataclass(frozen=True)
class PaymentResult:
    provider: PaymentProvider
    payment_id: str
    confirmation_url: str


def _create_mock_payment(base_url: str) -> PaymentResult:
    payment_id = f"mock-{secrets.token_urlsafe(16)}"
    confirmation_url = f"{base_url.rstrip('/')}/api/v1/payments/mock/{payment_id}"
    return PaymentResult(PaymentProvider.mock, payment_id, confirmation_url)


def _create_yookassa_payment(order: Order) -> PaymentResult:
    if not settings.yookassa_shop_id or not settings.yookassa_secret_key:
        raise APIError(
            500,
            "payment_error",
            "ЮKassa не настроена: задайте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY",
        )

    try:
        from yookassa import Configuration, Payment
    except ImportError as exc:  # pragma: no cover - dependency is in requirements
        raise APIError(500, "payment_error", "SDK ЮKassa не установлен") from exc

    Configuration.account_id = settings.yookassa_shop_id
    Configuration.secret_key = settings.yookassa_secret_key

    amount_value = f"{Decimal(order.total_kopecks) / Decimal(100):.2f}"
    return_url = (
        f"{settings.frontend_url.rstrip('/')}/checkout/result"
        f"?order_id={order.id}&token={order.guest_token}"
    )
    payload = {
        "amount": {"value": amount_value, "currency": "RUB"},
        "capture": True,
        "confirmation": {"type": "redirect", "return_url": return_url},
        "description": f"Заказ {order.number} — арт-пространство «Ворота»",
        "metadata": {"order_id": str(order.id)},
    }

    try:
        payment = Payment.create(payload, idempotence_key=str(uuid.uuid4()))
        payment_id = str(payment.id)
        confirmation_url = str(payment.confirmation.confirmation_url)
    except Exception as exc:
        raise APIError(
            500,
            "payment_error",
            "Не удалось создать платёж в ЮKassa",
        ) from exc

    return PaymentResult(PaymentProvider.yookassa, payment_id, confirmation_url)


def create_payment(order: Order, base_url: str) -> PaymentResult:
    if settings.payment_provider == PaymentProvider.mock.value:
        return _create_mock_payment(base_url)
    return _create_yookassa_payment(order)


@dataclass(frozen=True)
class VerifiedPayment:
    payment_id: str
    status: str
    amount_kopecks: int
    order_id: int | None


def _pick(obj: Any, name: str) -> Any:
    if isinstance(obj, dict):
        return obj.get(name)
    return getattr(obj, name, None)


def verify_yookassa_payment(payment_id: str) -> VerifiedPayment:
    """Ask the YooKassa API for the authoritative payment state.

    The webhook payload is only used to learn the payment id; status, amount and
    order id always come from this response.
    """

    if not settings.yookassa_shop_id or not settings.yookassa_secret_key:
        raise APIError(
            500,
            "payment_error",
            "ЮKassa не настроена: задайте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY",
        )

    try:
        from yookassa import Configuration, Payment
    except ImportError as exc:  # pragma: no cover - dependency is in requirements
        raise APIError(500, "payment_error", "SDK ЮKassa не установлен") from exc

    Configuration.account_id = settings.yookassa_shop_id
    Configuration.secret_key = settings.yookassa_secret_key

    try:
        payment = Payment.find(payment_id)
    except Exception as exc:
        raise APIError(
            500,
            "payment_error",
            "Не удалось проверить платёж в ЮKassa",
        ) from exc

    amount = _pick(payment, "amount") or {}
    value = _pick(amount, "value")
    currency = _pick(amount, "currency")
    if currency and str(currency) != "RUB":
        raise APIError(409, "amount_mismatch", "Валюта платежа не совпадает")

    try:
        amount_kopecks = int((Decimal(str(value)) * 100).quantize(Decimal(1)))
    except Exception as exc:
        raise APIError(409, "amount_mismatch", "Некорректная сумма платежа") from exc

    metadata = _pick(payment, "metadata") or {}
    raw_order_id = _pick(metadata, "order_id")
    order_id: int | None
    try:
        order_id = int(raw_order_id) if raw_order_id is not None else None
    except (TypeError, ValueError):
        order_id = None

    return VerifiedPayment(
        payment_id=str(_pick(payment, "id") or payment_id),
        status=str(_pick(payment, "status") or ""),
        amount_kopecks=amount_kopecks,
        order_id=order_id,
    )


def _lock_ticket_types(db: Session, ids: list[int]) -> dict[int, TicketType]:
    if not ids:
        return {}
    rows = db.scalars(
        select(TicketType)
        .where(TicketType.id.in_(ids))
        .order_by(TicketType.id)
        .with_for_update()
    ).all()
    return {row.id: row for row in rows}


def _order_quantities(order: Order) -> list[tuple[int, int]]:
    quantities: list[tuple[int, int]] = []
    for item in order.items or []:
        try:
            quantities.append((int(item["ticket_type_id"]), int(item["quantity"])))
        except (KeyError, TypeError, ValueError):
            continue
    return quantities


def _issue_tickets(db: Session, order: Order) -> None:
    for item in order.items or []:
        try:
            ticket_type_id = int(item["ticket_type_id"])
            quantity = int(item["quantity"])
        except (KeyError, TypeError, ValueError):
            continue
        for _ in range(quantity):
            db.add(
                Ticket(
                    order_id=order.id,
                    event_id=order.event_id,
                    ticket_type_id=ticket_type_id,
                    code=secrets.token_urlsafe(24),
                    holder_name=order.buyer_name,
                    status=TicketStatus.issued,
                )
            )


def process_payment_result(
    db: Session,
    *,
    payment_id: str,
    provider: PaymentProvider,
    success: bool,
    amount_kopecks: int | None = None,
    order_id: int | None = None,
    raise_missing: bool = False,
) -> Order | None:
    """Shared mock/webhook payment pipeline.

    Idempotency is guaranteed by locking the order row matched on ``payment_id``
    and returning early for orders that are already paid or refunded.
    """

    try:
        order = db.scalar(
            select(Order).where(Order.payment_id == payment_id).with_for_update()
        )
        if order is None:
            if raise_missing:
                raise APIError(404, "not_found", "Платёж не найден")
            return None

        if order.payment_provider is not None and order.payment_provider != provider:
            raise APIError(409, "payment_mismatch", "Провайдер платежа не совпадает")

        if order.status in (OrderStatus.paid, OrderStatus.refunded):
            return order

        if amount_kopecks is not None and amount_kopecks != order.total_kopecks:
            raise APIError(409, "amount_mismatch", "Сумма платежа не совпадает с заказом")
        if order_id is not None and order_id != order.id:
            raise APIError(409, "order_mismatch", "Платёж относится к другому заказу")

        if not success:
            if order.status == OrderStatus.pending:
                quantities = _order_quantities(order)
                locked = _lock_ticket_types(
                    db, sorted({ticket_type_id for ticket_type_id, _ in quantities})
                )
                for ticket_type_id, quantity in quantities:
                    ticket_type = locked.get(ticket_type_id)
                    if ticket_type is not None:
                        ticket_type.quantity_reserved = max(
                            ticket_type.quantity_reserved - quantity, 0
                        )
                order.status = OrderStatus.canceled
                order.expires_at = None
                db.commit()
            return order

        if order.status != OrderStatus.pending:
            raise APIError(
                409,
                "order_not_pending",
                "Заказ уже нельзя оплатить: изменился его статус",
            )

        quantities = _order_quantities(order)
        locked = _lock_ticket_types(
            db, sorted({ticket_type_id for ticket_type_id, _ in quantities})
        )
        for ticket_type_id, quantity in quantities:
            ticket_type = locked.get(ticket_type_id)
            if ticket_type is None:
                raise APIError(409, "ticket_type_missing", "Тип билета не найден")
            ticket_type.quantity_reserved = max(
                ticket_type.quantity_reserved - quantity, 0
            )
            ticket_type.quantity_sold += quantity

        _issue_tickets(db, order)
        order.status = OrderStatus.paid
        order.paid_at = utcnow()
        order.expires_at = None
        order.payment_provider = provider
        db.commit()

        send_order_paid_notifications(db, order)
        db.refresh(order)
        return order
    except Exception:
        db.rollback()
        raise
