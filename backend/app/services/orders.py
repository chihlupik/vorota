"""Order lifecycle, atomic seat reservation and cancellation."""

from __future__ import annotations

import secrets
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.errors import APIError
from app.models import Event, Order, Ticket, TicketType, User
from app.models.enums import EventStatus, OrderStatus, PaymentProvider, TicketStatus
from app.schemas.order import OrderCreate
from app.services.notifications import send_order_paid_notifications
from app.services.payments import create_payment
from app.services.time import utcnow


def _lock_ticket_types(db: Session, ticket_type_ids: list[int]) -> dict[int, TicketType]:
    if not ticket_type_ids:
        return {}
    rows = db.scalars(
        select(TicketType)
        .where(TicketType.id.in_(ticket_type_ids))
        .order_by(TicketType.id)
        .with_for_update()
    ).all()
    return {ticket_type.id: ticket_type for ticket_type in rows}


def _order_quantities(order: Order) -> list[tuple[int, int]]:
    quantities: list[tuple[int, int]] = []
    for item in order.items or []:
        try:
            quantities.append((int(item["ticket_type_id"]), int(item["quantity"])))
        except (KeyError, TypeError, ValueError):
            continue
    return quantities


def _assert_access(order: Order, user: User | None, guest_token: str | None) -> None:
    if user is not None and order.user_id == user.id:
        return
    if guest_token and secrets.compare_digest(guest_token, order.guest_token):
        return
    raise APIError(403, "forbidden", "Нет доступа к этому заказу")


def _issue_tickets(db: Session, order: Order, lines: list[tuple[TicketType, int]]) -> None:
    for ticket_type, quantity in lines:
        for _ in range(quantity):
            ticket = Ticket(
                order_id=order.id,
                event_id=order.event_id,
                ticket_type_id=ticket_type.id,
                code=secrets.token_urlsafe(24),
                holder_name=order.buyer_name,
                status=TicketStatus.issued,
            )
            db.add(ticket)
            order.tickets.append(ticket)


def _pay_free_order(
    db: Session,
    order: Order,
    lines: list[tuple[TicketType, int]],
    now,
) -> None:
    order.status = OrderStatus.paid
    order.paid_at = now
    order.expires_at = None
    order.payment_provider = None

    for ticket_type, quantity in lines:
        ticket_type.quantity_reserved = max(ticket_type.quantity_reserved - quantity, 0)
        ticket_type.quantity_sold += quantity

    _issue_tickets(db, order, lines)


def create_order(
    db: Session,
    payload: OrderCreate,
    user: User | None,
    base_url: str,
) -> Order:
    event = db.scalar(
        select(Event).where(
            Event.id == payload.event_id,
            Event.status == EventStatus.published,
        )
    )
    if event is None:
        raise APIError(404, "not_found", "Событие не найдено")

    ticket_type_ids = sorted({item.ticket_type_id for item in payload.items})
    now = utcnow()

    try:
        locked = _lock_ticket_types(db, ticket_type_ids)
        missing = [ticket_type_id for ticket_type_id in ticket_type_ids if ticket_type_id not in locked]
        if missing:
            raise APIError(
                400,
                "invalid_ticket_type",
                "Один или несколько типов билетов не найдены",
                details=[{"field": "items", "message": f"ticket_type_id={value}"} for value in missing],
            )

        lines: list[tuple[TicketType, int]] = []
        total_kopecks = 0
        for item in payload.items:
            ticket_type = locked[item.ticket_type_id]
            if ticket_type.event_id != event.id:
                raise APIError(
                    400,
                    "invalid_ticket_type",
                    "Тип билета относится к другому событию",
                )
            if item.quantity > ticket_type.per_order_limit:
                raise APIError(
                    400,
                    "limit_exceeded",
                    f"Максимум {ticket_type.per_order_limit} билетов этого типа на заказ",
                    details=[{"field": "items", "message": ticket_type.name}],
                )
            if not ticket_type.sales_active:
                raise APIError(
                    409,
                    "sales_closed",
                    "Продажа билетов на этот тип закрыта",
                    details=[{"field": "items", "message": ticket_type.name}],
                )
            left = ticket_type.quantity_left
            if left is not None and item.quantity > left:
                raise APIError(
                    409,
                    "not_enough_tickets",
                    f"Недостаточно билетов «{ticket_type.name}»: осталось {left}",
                    details=[{"field": "items", "message": ticket_type.name}],
                )
            lines.append((ticket_type, item.quantity))
            total_kopecks += ticket_type.price_kopecks * item.quantity

        buyer_email = str(payload.buyer.email).strip().lower()
        linked_user_id = (
            user.id
            if user is not None and user.email.lower() == buyer_email
            else None
        )

        order = Order(
            number=f"VR-TMP-{secrets.token_hex(8)}",
            user_id=linked_user_id,
            event_id=event.id,
            items=[
                {
                    "ticket_type_id": ticket_type.id,
                    "name": ticket_type.name,
                    "quantity": quantity,
                    "price_kopecks": ticket_type.price_kopecks,
                }
                for ticket_type, quantity in lines
            ],
            total_kopecks=total_kopecks,
            status=OrderStatus.pending,
            buyer_name=payload.buyer.name,
            buyer_email=buyer_email,
            buyer_phone=payload.buyer.phone,
            consent_at=now,
            guest_token=secrets.token_urlsafe(32),
        )
        db.add(order)
        db.flush()

        order.number = f"VR-{order.id:06d}"

        for ticket_type, quantity in lines:
            ticket_type.quantity_reserved += quantity

        if total_kopecks == 0:
            _pay_free_order(db, order, lines, now)
        else:
            order.payment_provider = PaymentProvider(settings.payment_provider)
            order.expires_at = now + timedelta(minutes=15)
            payment = create_payment(order, base_url)
            order.payment_id = payment.payment_id
            order.confirmation_url = payment.confirmation_url

        db.commit()
        db.refresh(order)
        if order.status == OrderStatus.paid:
            send_order_paid_notifications(db, order)
        return order
    except Exception:
        db.rollback()
        raise


def get_order_for_access(
    db: Session,
    order_id: int,
    user: User | None,
    guest_token: str | None,
) -> Order:
    order = db.scalar(
        select(Order)
        .options(
            selectinload(Order.tickets).selectinload(Ticket.event),
            selectinload(Order.tickets).selectinload(Ticket.ticket_type),
        )
        .where(Order.id == order_id)
    )
    if order is None:
        raise APIError(404, "not_found", "Заказ не найден")
    _assert_access(order, user, guest_token)
    return order


def cancel_order(
    db: Session,
    order_id: int,
    user: User | None,
    guest_token: str | None,
) -> Order:
    now = utcnow()
    try:
        order = db.scalar(select(Order).where(Order.id == order_id).with_for_update())
        if order is None:
            raise APIError(404, "not_found", "Заказ не найден")
        _assert_access(order, user, guest_token)

        quantities = _order_quantities(order)
        ticket_type_ids = sorted({ticket_type_id for ticket_type_id, _ in quantities})

        if order.status == OrderStatus.pending:
            locked = _lock_ticket_types(db, ticket_type_ids)
            for ticket_type_id, quantity in quantities:
                ticket_type = locked.get(ticket_type_id)
                if ticket_type is not None:
                    ticket_type.quantity_reserved = max(
                        ticket_type.quantity_reserved - quantity, 0
                    )
            order.status = OrderStatus.canceled
        elif order.status == OrderStatus.paid and order.total_kopecks == 0:
            event = db.get(Event, order.event_id)
            event_end = (event.date_end or event.date_start) if event is not None else None
            if event_end is not None and event_end <= now:
                raise APIError(
                    400,
                    "cancel_not_allowed",
                    "Нельзя отменить заказ: событие уже прошло",
                )

            tickets = db.scalars(
                select(Ticket).where(Ticket.order_id == order.id)
            ).all()
            if any(ticket.status == TicketStatus.used for ticket in tickets):
                raise APIError(
                    400,
                    "cancel_not_allowed",
                    "Нельзя отменить заказ: билеты уже использованы",
                )

            locked = _lock_ticket_types(db, ticket_type_ids)
            for ticket_type_id, quantity in quantities:
                ticket_type = locked.get(ticket_type_id)
                if ticket_type is not None:
                    ticket_type.quantity_sold = max(ticket_type.quantity_sold - quantity, 0)
            for ticket in tickets:
                ticket.status = TicketStatus.canceled
            order.status = OrderStatus.canceled
        elif order.status == OrderStatus.paid and order.total_kopecks > 0:
            raise APIError(
                400,
                "cancel_not_allowed",
                "Оплаченный заказ можно отменить только через администратора",
            )
        else:
            raise APIError(
                400,
                "cancel_not_allowed",
                "Этот заказ нельзя отменить",
            )

        db.commit()
        db.refresh(order)
        return order
    except Exception:
        db.rollback()
        raise


def get_user_orders(
    db: Session,
    user: User,
    page: int,
    page_size: int,
) -> tuple[list[Order], int]:
    base = select(Order).where(Order.user_id == user.id)
    total = int(db.scalar(select(func.count()).select_from(base.subquery())) or 0)
    orders = db.scalars(
        base.options(
            selectinload(Order.tickets).selectinload(Ticket.event),
            selectinload(Order.tickets).selectinload(Ticket.ticket_type),
        )
        .order_by(Order.created_at.desc(), Order.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(orders), total
