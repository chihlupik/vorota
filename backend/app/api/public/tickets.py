"""Ticket pages, personal tickets and QR image endpoints."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Response

from app.api.deps import CurrentUser, DbSession
from app.schemas.ticket import PublicTicketOut, TicketOut
from app.services.tickets import (
    generate_qr_png,
    get_public_ticket,
    get_ticket_for_user,
    get_user_tickets,
)

router = APIRouter(tags=["tickets"])


@router.get("/me/tickets", response_model=list[TicketOut])
def my_tickets(
    db: DbSession,
    user: CurrentUser,
    scope: Literal["upcoming", "past"] = "upcoming",
) -> list[TicketOut]:
    return get_user_tickets(db, user, scope)


@router.get("/tickets/{ticket_id}/qr.png")
def ticket_qr(ticket_id: int, db: DbSession, user: CurrentUser) -> Response:
    ticket = get_ticket_for_user(db, ticket_id, user)
    png = generate_qr_png(ticket.code)
    return Response(
        content=png,
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="ticket-{ticket.id}.png"'},
    )


@router.get("/tickets/{ticket_id}", response_model=TicketOut)
def read_ticket(ticket_id: int, db: DbSession, user: CurrentUser) -> TicketOut:
    return get_ticket_for_user(db, ticket_id, user)


@router.get("/public/tickets/{code}", response_model=PublicTicketOut)
def public_ticket(code: str, db: DbSession) -> PublicTicketOut:
    return get_public_ticket(db, code)
