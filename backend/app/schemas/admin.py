"""Admin CMS, ticket, order, analytics and media schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.enums import (
    EventStatus,
    EventType,
    NotificationChannel,
    NotificationStatus,
    PageStatus,
    TicketStatus,
)
from app.schemas.event import EventSummary, ExternalLinkOut
from app.schemas.ticket import TicketOut


class ExternalLinkIn(BaseModel):
    platform: str = Field(min_length=1, max_length=64)
    url: str = Field(min_length=1, max_length=1024)


class EventAdminCreate(BaseModel):
    slug: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=500)
    subtitle: str | None = Field(default=None, max_length=500)
    type: EventType = EventType.other
    description_html: str = ""
    cover_url: str = Field(
        default="https://picsum.photos/seed/vorota-event/1200/800", max_length=1024
    )
    gallery_urls: list[str] = Field(default_factory=list)
    venue: str = Field(min_length=1, max_length=255)
    address: str = Field(
        default="Калининград, ул. Литовский вал, 61", min_length=1, max_length=500
    )
    date_start: datetime
    date_end: datetime | None = None
    age_limit: str = Field(default="0+", max_length=8)
    status: EventStatus = EventStatus.draft
    external_links: list[ExternalLinkIn] = Field(default_factory=list)
    seo_title: str | None = Field(default=None, max_length=255)
    seo_description: str | None = Field(default=None, max_length=500)

    @field_validator("slug")
    @classmethod
    def clean_slug(cls, value: str) -> str:
        value = value.strip().lower()
        if not value:
            raise ValueError("Slug не может быть пустым")
        return value

    @model_validator(mode="after")
    def dates_ordered(self) -> EventAdminCreate:
        if self.date_end is not None and self.date_end < self.date_start:
            raise ValueError("date_end не может быть раньше date_start")
        return self


class EventAdminUpdate(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=255)
    title: str | None = Field(default=None, min_length=1, max_length=500)
    subtitle: str | None = Field(default=None, max_length=500)
    type: EventType | None = None
    description_html: str | None = None
    cover_url: str | None = Field(default=None, max_length=1024)
    gallery_urls: list[str] | None = None
    venue: str | None = Field(default=None, min_length=1, max_length=255)
    address: str | None = Field(default=None, min_length=1, max_length=500)
    date_start: datetime | None = None
    date_end: datetime | None = None
    age_limit: str | None = Field(default=None, max_length=8)
    status: EventStatus | None = None
    external_links: list[ExternalLinkIn] | None = None
    seo_title: str | None = Field(default=None, max_length=255)
    seo_description: str | None = Field(default=None, max_length=500)

    @field_validator("slug")
    @classmethod
    def clean_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip().lower()
        if not value:
            raise ValueError("Slug не может быть пустым")
        return value


class TicketTypeAdminOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_id: int
    name: str
    price_kopecks: int
    quantity_total: int | None = None
    quantity_sold: int
    quantity_reserved: int
    quantity_left: int | None = None
    per_order_limit: int
    sales_start: datetime | None = None
    sales_end: datetime | None = None
    sales_active: bool


class TicketTypeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    price_kopecks: int = Field(default=0, ge=0)
    quantity_total: int | None = Field(default=None, ge=0)
    per_order_limit: int = Field(default=6, ge=1, le=100)
    sales_start: datetime | None = None
    sales_end: datetime | None = None


class TicketTypeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    price_kopecks: int | None = Field(default=None, ge=0)
    quantity_total: int | None = Field(default=None, ge=0)
    per_order_limit: int | None = Field(default=None, ge=1, le=100)
    sales_start: datetime | None = None
    sales_end: datetime | None = None


class PageCreate(BaseModel):
    slug: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=500)
    content_html: str = ""
    status: PageStatus = PageStatus.draft
    seo_title: str | None = Field(default=None, max_length=255)
    seo_description: str | None = Field(default=None, max_length=500)

    @field_validator("slug")
    @classmethod
    def clean_slug(cls, value: str) -> str:
        value = value.strip().lower()
        if not value:
            raise ValueError("Slug не может быть пустым")
        return value


class PageUpdate(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=255)
    title: str | None = Field(default=None, min_length=1, max_length=500)
    content_html: str | None = None
    status: PageStatus | None = None
    seo_title: str | None = Field(default=None, max_length=255)
    seo_description: str | None = Field(default=None, max_length=500)

    @field_validator("slug")
    @classmethod
    def clean_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip().lower()
        if not value:
            raise ValueError("Slug не может быть пустым")
        return value


class MediaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    url: str
    alt: str
    created_at: datetime


class NotificationLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    channel: NotificationChannel
    recipient: str
    template: str
    order_id: int | None = None
    status: NotificationStatus
    error: str | None = None
    created_at: datetime


class CheckInIn(BaseModel):
    code: str = Field(min_length=1, max_length=128)


class CheckInOut(BaseModel):
    result: Literal["ok", "already_used", "invalid", "canceled"]
    ticket: TicketOut | None = None
    event: EventSummary | None = None


class SalesByDay(BaseModel):
    date: str
    revenue_kopecks: int
    tickets: int


class TopEvent(BaseModel):
    event_id: int
    title: str
    tickets: int
    revenue_kopecks: int


class AnalyticsOverview(BaseModel):
    revenue_kopecks: int
    orders_created: int
    orders_paid: int
    tickets_sold: int
    registrations: int
    checkins: int
    conversion: float
    sales_by_day: list[SalesByDay]
    top_events: list[TopEvent]


class AdminOrderOut(BaseModel):
    """Order representation returned by admin list/detail endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    number: str
    user_id: int | None = None
    event_id: int
    items: list[dict[str, Any]]
    total_kopecks: int
    status: str
    buyer_name: str
    buyer_email: str
    buyer_phone: str | None = None
    consent_at: datetime
    payment_provider: str | None = None
    payment_id: str | None = None
    confirmation_url: str | None = None
    paid_at: datetime | None = None
    expires_at: datetime | None = None
    reminder_sent_at: datetime | None = None
    created_at: datetime
    tickets: list[TicketOut] = Field(default_factory=list)


class TicketStatusOut(BaseModel):
    """Small helper used by admin responses that need a ticket status."""

    status: TicketStatus


__all__ = [
    "AdminOrderOut",
    "AnalyticsOverview",
    "CheckInIn",
    "CheckInOut",
    "EventAdminCreate",
    "EventAdminUpdate",
    "ExternalLinkIn",
    "ExternalLinkOut",
    "MediaOut",
    "NotificationLogOut",
    "PageCreate",
    "PageUpdate",
    "SalesByDay",
    "TicketStatusOut",
    "TicketTypeAdminOut",
    "TicketTypeCreate",
    "TicketTypeUpdate",
    "TopEvent",
]
