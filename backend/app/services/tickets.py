"""Ticket access checks, listing and QR generation."""

from __future__ import annotations

from io import BytesIO
from typing import Literal

import qrcode
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.errors import APIError
from app.models import Event, Order, Ticket, User
from app.models.enums import TicketStatus, UserRole
from app.services.time import utcnow


def generate_qr_png(code: str) -> bytes:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=4,
    )
    qr.add_data(code)
    qr.make(fit=True)
    image = qr.make_image(fill_color="black", back_color="white")

    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def get_ticket_for_user(db: Session, ticket_id: int, user: User) -> Ticket:
    ticket = db.scalar(
        select(Ticket)
        .options(
            selectinload(Ticket.event),
            selectinload(Ticket.ticket_type),
            selectinload(Ticket.order),
        )
        .where(Ticket.id == ticket_id)
    )
    if ticket is None:
        raise APIError(404, "not_found", "Билет не найден")

    if user.role == UserRole.admin:
        return ticket
    if ticket.order is not None and ticket.order.user_id == user.id:
        return ticket
    raise APIError(403, "forbidden", "Нет доступа к этому билету")


def get_public_ticket(db: Session, code: str) -> Ticket:
    ticket = db.scalar(
        select(Ticket)
        .options(selectinload(Ticket.event), selectinload(Ticket.ticket_type))
        .where(Ticket.code == code)
    )
    if ticket is None:
        raise APIError(404, "not_found", "Билет не найден")
    return ticket


def get_user_tickets(
    db: Session,
    user: User,
    scope: Literal["upcoming", "past"],
) -> list[Ticket]:
    now = utcnow()
    event_date = func.coalesce(Event.date_end, Event.date_start)

    stmt = (
        select(Ticket)
        .join(Order, Ticket.order_id == Order.id)
        .join(Event, Ticket.event_id == Event.id)
        .where(
            Order.user_id == user.id,
            Ticket.status != TicketStatus.canceled,
        )
        .options(selectinload(Ticket.event), selectinload(Ticket.ticket_type))
    )

    if scope == "past":
        stmt = stmt.where(event_date < now).order_by(event_date.desc(), Event.date_start.desc())
    else:
        stmt = stmt.where(event_date >= now).order_by(event_date.asc(), Event.date_start.asc())

    return list(db.scalars(stmt).all())
