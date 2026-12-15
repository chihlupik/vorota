"""Public catalogue queries (published events and pages)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.errors import APIError
from app.models import Event, Page, TicketType
from app.models.enums import EventStatus, EventType, PageStatus
from app.services.time import as_utc

EventSort = Literal["date_asc", "date_desc", "price_asc"]
PriceFilter = Literal["free", "paid"]


def _min_price_subquery():
    return (
        select(
            TicketType.event_id.label("event_id"),
            func.min(TicketType.price_kopecks).label("min_price"),
        )
        .group_by(TicketType.event_id)
        .subquery()
    )


def _apply_filters(
    stmt: Select,
    min_price_subquery,
    *,
    type_: EventType | None,
    q: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
    price: PriceFilter | None,
) -> Select:
    if type_ is not None:
        stmt = stmt.where(Event.type == type_)

    if q and q.strip():
        stmt = stmt.where(Event.title.ilike(f"%{q.strip()}%"))

    date_from = as_utc(date_from)
    date_to = as_utc(date_to)
    if date_from is not None:
        stmt = stmt.where(func.coalesce(Event.date_end, Event.date_start) >= date_from)
    if date_to is not None:
        stmt = stmt.where(Event.date_start <= date_to)

    if price == "free":
        stmt = stmt.where(
            or_(
                min_price_subquery.c.min_price.is_(None),
                min_price_subquery.c.min_price == 0,
            )
        )
    elif price == "paid":
        stmt = stmt.where(min_price_subquery.c.min_price > 0)

    return stmt


def list_published_events(
    db: Session,
    *,
    type_: EventType | None,
    q: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
    price: PriceFilter | None,
    sort: EventSort,
    page: int,
    page_size: int,
) -> tuple[list[tuple[Event, int | None]], int]:
    min_price = _min_price_subquery()
    stmt = (
        select(Event, min_price.c.min_price)
        .outerjoin(min_price, Event.id == min_price.c.event_id)
        .where(Event.status == EventStatus.published)
    )
    stmt = _apply_filters(
        stmt,
        min_price,
        type_=type_,
        q=q,
        date_from=date_from,
        date_to=date_to,
        price=price,
    )

    total = int(
        db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    )

    if sort == "date_desc":
        ordering = (Event.date_start.desc(), Event.id.desc())
    elif sort == "price_asc":
        ordering = (
            min_price.c.min_price.asc().nulls_last(),
            Event.date_start.asc(),
            Event.id.asc(),
        )
    else:
        ordering = (Event.date_start.asc(), Event.id.asc())

    rows = db.execute(
        stmt.order_by(*ordering).offset((page - 1) * page_size).limit(page_size)
    ).all()
    return [(row[0], row[1]) for row in rows], total


def get_published_event(db: Session, slug: str) -> Event:
    event = db.scalar(
        select(Event)
        .options(selectinload(Event.ticket_types))
        .where(Event.slug == slug, Event.status == EventStatus.published)
    )
    if event is None:
        raise APIError(404, "not_found", "Событие не найдено")
    return event


def get_published_page(db: Session, slug: str) -> Page:
    page = db.scalar(
        select(Page).where(Page.slug == slug, Page.status == PageStatus.published)
    )
    if page is None:
        raise APIError(404, "not_found", "Страница не найдена")
    return page
