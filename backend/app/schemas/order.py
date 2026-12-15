"""Order request/response schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.models.enums import OrderStatus, PaymentProvider
from app.schemas.ticket import TicketOut
from app.schemas.types import EmailAddress


class OrderItemIn(BaseModel):
    ticket_type_id: int = Field(gt=0)
    quantity: int = Field(ge=1)


class BuyerIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    email: EmailAddress
    phone: str | None = Field(default=None, max_length=32)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Имя не может быть пустым")
        return value


class OrderCreate(BaseModel):
    event_id: int = Field(gt=0)
    items: list[OrderItemIn] = Field(min_length=1)
    buyer: BuyerIn
    consent: bool

    @field_validator("consent")
    @classmethod
    def consent_required(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Необходимо согласие на обработку персональных данных")
        return value

    @model_validator(mode="after")
    def no_duplicate_ticket_types(self) -> OrderCreate:
        ids = [item.ticket_type_id for item in self.items]
        if len(ids) != len(set(ids)):
            raise ValueError("Типы билетов в заказе не должны повторяться")
        return self


class OrderItemOut(BaseModel):
    ticket_type_id: int
    name: str
    quantity: int
    price_kopecks: int


class OrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    number: str
    user_id: int | None = None
    event_id: int
    items: list[OrderItemOut]
    total_kopecks: int
    status: OrderStatus
    buyer_name: str
    buyer_email: EmailAddress
    buyer_phone: str | None = None
    consent_at: datetime
    payment_provider: PaymentProvider | None = None
    payment_id: str | None = None
    confirmation_url: str | None = None
    paid_at: datetime | None = None
    expires_at: datetime | None = None
    reminder_sent_at: datetime | None = None
    created_at: datetime
    tickets: list[TicketOut] = Field(default_factory=list)


class OrderCreatedOut(OrderOut):
    """Creation response includes the guest token; regular GET responses do not."""

    guest_token: str
