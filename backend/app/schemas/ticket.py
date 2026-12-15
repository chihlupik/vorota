"""Ticket response schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.enums import TicketStatus
from app.schemas.event import EventSummary


class TicketTypeSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    price_kopecks: int


class TicketOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: int
    event_id: int
    ticket_type_id: int
    code: str
    holder_name: str
    status: TicketStatus
    used_at: datetime | None = None
    event: EventSummary | None = None
    ticket_type: TicketTypeSummary | None = None


class PublicTicketOut(BaseModel):
    """Ticket data safe to show on the public ``/t/{code}`` page."""

    model_config = ConfigDict(from_attributes=True)

    code: str
    holder_name: str
    status: TicketStatus
    used_at: datetime | None = None
    event: EventSummary
    ticket_type: TicketTypeSummary
