"""Ticket type model and derived availability helpers."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.config import settings
from app.models.base import Base

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.ticket import Ticket


class TicketType(Base):
    __tablename__ = "ticket_types"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    event_id: Mapped[int] = mapped_column(
        ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    price_kopecks: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    quantity_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    quantity_sold: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    quantity_reserved: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    per_order_limit: Mapped[int] = mapped_column(Integer, nullable=False, default=6, server_default="6")

    sales_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sales_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    event: Mapped[Event] = relationship(back_populates="ticket_types")
    tickets: Mapped[list[Ticket]] = relationship(back_populates="ticket_type")

    @property
    def quantity_left(self) -> int | None:
        if self.quantity_total is None:
            return None
        return max(self.quantity_total - self.quantity_sold - self.quantity_reserved, 0)

    @property
    def effective_sales_end(self) -> datetime | None:
        if self.sales_end is not None:
            return self.sales_end
        if self.event is None:
            return None
        return self.event.date_end or self.event.date_start

    @property
    def sales_active(self) -> bool:
        now = datetime.now(tz=ZoneInfo(settings.event_timezone))
        if self.sales_start is not None and now < self.sales_start:
            return False
        sales_end = self.effective_sales_end
        return sales_end is None or now <= sales_end
