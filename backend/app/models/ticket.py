"""Issued ticket model."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base
from app.models.enums import TicketStatus

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.order import Order
    from app.models.ticket_type import TicketType
    from app.models.user import User


class Ticket(Base):
    __tablename__ = "tickets"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    order_id: Mapped[int] = mapped_column(
        ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    event_id: Mapped[int] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    ticket_type_id: Mapped[int] = mapped_column(
        ForeignKey("ticket_types.id", ondelete="RESTRICT"), nullable=False, index=True
    )

    code: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    holder_name: Mapped[str] = mapped_column(String(255), nullable=False)

    status: Mapped[TicketStatus] = mapped_column(
        SAEnum(
            TicketStatus,
            name="ticket_status",
            native_enum=False,
            length=16,
            create_constraint=True,
        ),
        nullable=False,
        default=TicketStatus.issued,
        server_default=TicketStatus.issued.value,
        index=True,
    )

    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    used_by_admin_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    order: Mapped[Order] = relationship(back_populates="tickets")
    event: Mapped[Event] = relationship(back_populates="tickets")
    ticket_type: Mapped[TicketType] = relationship(back_populates="tickets")
    used_by_admin: Mapped[User | None] = relationship(
        back_populates="checked_in_tickets",
        foreign_keys=[used_by_admin_id],
    )
