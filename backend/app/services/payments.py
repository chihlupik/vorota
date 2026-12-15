"""Payment provider abstraction (mock and YooKassa)."""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from decimal import Decimal

from app.config import settings
from app.errors import APIError
from app.models import Order
from app.models.enums import PaymentProvider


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
