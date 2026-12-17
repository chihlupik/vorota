"""Public events and CMS pages."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter
from pydantic import BeforeValidator

from app.api.deps import DbSession, Pagination
from app.errors import APIError
from app.models.enums import EventType
from app.schemas.common import Page
from app.schemas.event import EventCard, EventDetail
from app.schemas.page import PageOut
from app.services.catalog import (
    EventSort,
    PriceFilter,
    get_published_event,
    get_published_page,
    list_published_events,
)
from app.services.time import as_utc

router = APIRouter(tags=["public"])


def _empty_to_none(value: object) -> object:
    """Treat blank query values (e.g. ``?type=``) as an omitted filter."""
    if isinstance(value, str) and not value.strip():
        return None
    return value


@router.get("/events", response_model=Page[EventCard])
def list_events(
    db: DbSession,
    pages: Pagination,
    type: Annotated[EventType | None, BeforeValidator(_empty_to_none)] = None,
    q: Annotated[str | None, BeforeValidator(_empty_to_none)] = None,
    date_from: Annotated[datetime | None, BeforeValidator(_empty_to_none)] = None,
    date_to: Annotated[datetime | None, BeforeValidator(_empty_to_none)] = None,
    price: Annotated[PriceFilter | None, BeforeValidator(_empty_to_none)] = None,
    sort: EventSort = "date_asc",
) -> Page[EventCard]:
    page, page_size = pages
    if date_from is not None and date_to is not None and as_utc(date_from) > as_utc(date_to):
        raise APIError(400, "bad_request", "date_from не может быть позже date_to")

    rows, total = list_published_events(
        db,
        type_=type,
        q=q,
        date_from=date_from,
        date_to=date_to,
        price=price,
        sort=sort,
        page=page,
        page_size=page_size,
    )

    items = [
        EventCard(
            id=event.id,
            slug=event.slug,
            title=event.title,
            type=event.type,
            cover_url=event.cover_url,
            date_start=event.date_start,
            date_end=event.date_end,
            venue=event.venue,
            min_price_kopecks=min_price,
            is_free=min_price is None or min_price == 0,
        )
        for event, min_price in rows
    ]
    return Page[EventCard](items=items, total=total, page=page, page_size=page_size)


@router.get("/events/{slug}", response_model=EventDetail)
def get_event(slug: str, db: DbSession) -> EventDetail:
    return get_published_event(db, slug)


@router.get("/pages/{slug}", response_model=PageOut)
def get_page(slug: str, db: DbSession) -> PageOut:
    return get_published_page(db, slug)
