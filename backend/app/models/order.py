"""Order model."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedAtMixin
from app.models.enums import OrderStatus, PaymentProvider

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.notification import NotificationLog
    from app.models.ticket import Ticket
    from app.models.user import User


class Order(Base, CreatedAtMixin):
    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    number: Mapped[str] = mapped_column(String(32), nullable=False, unique=True, index=True)

    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    event_id: Mapped[int] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), nullable=False, index=True
    )

    items: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    total_kopecks: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    status: Mapped[OrderStatus] = mapped_column(
        SAEnum(
            OrderStatus,
            name="order_status",
            native_enum=False,
            length=16,
            create_constraint=True,
        ),
        nullable=False,
        default=OrderStatus.pending,
        server_default=OrderStatus.pending.value,
        index=True,
    )

    buyer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    buyer_email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    buyer_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)

    consent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    guest_token: Mapped[str] = mapped_column(
        String(128), nullable=False, unique=True, index=True
    )

    payment_provider: Mapped[PaymentProvider | None] = mapped_column(
        SAEnum(
            PaymentProvider,
            name="payment_provider",
            native_enum=False,
            length=16,
            create_constraint=True,
        ),
        nullable=True,
    )
    payment_id: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True, index=True)
    confirmation_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reminder_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User | None] = relationship(back_populates="orders")
    event: Mapped[Event] = relationship(back_populates="orders")
    tickets: Mapped[list[Ticket]] = relationship(
        back_populates="order",
        cascade="all, delete-orphan",
        order_by="Ticket.id",
    )
    notification_logs: Mapped[list[NotificationLog]] = relationship(back_populates="order")
