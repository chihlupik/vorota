"""Event model."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import DateTime, String, Text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin
from app.models.enums import EventStatus, EventType

if TYPE_CHECKING:
    from app.models.order import Order
    from app.models.ticket import Ticket
    from app.models.ticket_type import TicketType


class Event(Base, TimestampMixin):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    slug: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    subtitle: Mapped[str | None] = mapped_column(String(500), nullable=True)

    type: Mapped[EventType] = mapped_column(
        SAEnum(EventType, name="event_type", native_enum=False, length=32, create_constraint=True),
        nullable=False,
        default=EventType.other,
        server_default=EventType.other.value,
    )
    description_html: Mapped[str] = mapped_column(Text, nullable=False, default="")
    cover_url: Mapped[str] = mapped_column(String(1024), nullable=False, default="")
    gallery_urls: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )

    venue: Mapped[str] = mapped_column(String(255), nullable=False)
    address: Mapped[str] = mapped_column(String(500), nullable=False)

    date_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    date_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    age_limit: Mapped[str] = mapped_column(String(8), nullable=False, default="0+", server_default="0+")

    status: Mapped[EventStatus] = mapped_column(
        SAEnum(
            EventStatus,
            name="event_status",
            native_enum=False,
            length=16,
            create_constraint=True,
        ),
        nullable=False,
        default=EventStatus.draft,
        server_default=EventStatus.draft.value,
        index=True,
    )

    external_links: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )

    seo_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    seo_description: Mapped[str | None] = mapped_column(String(500), nullable=True)

    ticket_types: Mapped[list[TicketType]] = relationship(
        back_populates="event",
        cascade="all, delete-orphan",
        order_by="TicketType.id",
    )
    orders: Mapped[list[Order]] = relationship(back_populates="event")
    tickets: Mapped[list[Ticket]] = relationship(back_populates="event")
