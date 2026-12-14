"""User account model."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy import Boolean, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedAtMixin
from app.models.enums import UserRole

if TYPE_CHECKING:
    from app.models.order import Order
    from app.models.ticket import Ticket


class User(Base, CreatedAtMixin):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)

    role: Mapped[UserRole] = mapped_column(
        SAEnum(UserRole, name="user_role", native_enum=False, length=16, create_constraint=True),
        nullable=False,
        default=UserRole.visitor,
        server_default=UserRole.visitor.value,
    )

    telegram_chat_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notify_email: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    notify_telegram: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    orders: Mapped[list[Order]] = relationship(back_populates="user")
    checked_in_tickets: Mapped[list[Ticket]] = relationship(
        back_populates="used_by_admin",
        foreign_keys="Ticket.used_by_admin_id",
    )
