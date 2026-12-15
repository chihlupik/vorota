"""Public catalogue schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.enums import EventStatus, EventType


class ExternalLinkOut(BaseModel):
    platform: str
    url: str


class TicketTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    price_kopecks: int
    quantity_total: int | None = None
    quantity_left: int | None = None
    per_order_limit: int
    sales_start: datetime | None = None
    sales_end: datetime | None = None
    sales_active: bool


class EventCard(BaseModel):
    id: int
    slug: str
    title: str
    type: EventType
    cover_url: str
    date_start: datetime
    date_end: datetime | None = None
    venue: str
    min_price_kopecks: int | None = None
    is_free: bool


class EventDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    slug: str
    title: str
    subtitle: str | None = None
    type: EventType
    description_html: str
    cover_url: str
    gallery_urls: list[str]
    venue: str
    address: str
    date_start: datetime
    date_end: datetime | None = None
    age_limit: str
    status: EventStatus
    external_links: list[ExternalLinkOut]
    seo_title: str | None = None
    seo_description: str | None = None
    ticket_types: list[TicketTypeOut]
    created_at: datetime
    updated_at: datetime


class EventSummary(BaseModel):
    """Compact event representation embedded in ticket responses."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    slug: str
    title: str
    type: EventType
    cover_url: str
    date_start: datetime
    date_end: datetime | None = None
    venue: str
    address: str
