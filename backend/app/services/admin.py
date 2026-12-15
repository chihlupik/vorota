"""Admin domain services: events, tickets, orders, pages and analytics."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.errors import APIError
from app.models import Event, Order, Page, Ticket, TicketType
from app.models.enums import (
    EventStatus,
    EventType,
    OrderStatus,
    PageStatus,
    TicketStatus,
)
from app.schemas.admin import (
    AnalyticsOverview,
    EventAdminCreate,
    EventAdminUpdate,
    PageCreate,
    PageUpdate,
    SalesByDay,
    TicketTypeCreate,
    TicketTypeUpdate,
    TopEvent,
)
from app.services.time import as_utc, utcnow


def _event_load_options():
    return (selectinload(Event.ticket_types),)


def _normalize_event_dates(payload: dict[str, Any]) -> dict[str, Any]:
    if "date_start" in payload:
        payload["date_start"] = as_utc(payload["date_start"])
    if "date_end" in payload:
        payload["date_end"] = as_utc(payload["date_end"])
    return payload


def _check_event_dates(event: Event) -> None:
    if event.date_end is not None and event.date_end < event.date_start:
        raise APIError(400, "bad_request", "date_end не может быть раньше date_start")


def list_admin_events(
    db: Session,
    *,
    status: EventStatus | None,
    type_: EventType | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[Event], int]:
    stmt = select(Event).options(*_event_load_options())
    if status is not None:
        stmt = stmt.where(Event.status == status)
    if type_ is not None:
        stmt = stmt.where(Event.type == type_)
    if q and q.strip():
        stmt = stmt.where(Event.title.ilike(f"%{q.strip()}%"))

    total = int(
        db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    )
    rows = db.scalars(
        stmt.order_by(Event.date_start.desc(), Event.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(rows), total


def get_admin_event(db: Session, event_id: int) -> Event:
    event = db.scalar(
        select(Event).options(*_event_load_options()).where(Event.id == event_id)
    )
    if event is None:
        raise APIError(404, "not_found", "Событие не найдено")
    return event


def _ensure_unique_slug(db: Session, slug: str, *, exclude_id: int | None = None) -> None:
    stmt = select(Event.id).where(Event.slug == slug)
    if exclude_id is not None:
        stmt = stmt.where(Event.id != exclude_id)
    if db.scalar(stmt) is not None:
        raise APIError(409, "slug_taken", "Событие с таким slug уже существует")


def create_admin_event(db: Session, payload: EventAdminCreate) -> Event:
    _ensure_unique_slug(db, payload.slug)
    data = _normalize_event_dates(payload.model_dump())
    data["external_links"] = [link.model_dump() for link in payload.external_links]
    event = Event(**data)
    db.add(event)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return get_admin_event(db, event.id)


def update_admin_event(db: Session, event_id: int, payload: EventAdminUpdate) -> Event:
    event = get_admin_event(db, event_id)
    data = _normalize_event_dates(payload.model_dump(exclude_unset=True))

    if "slug" in data:
        _ensure_unique_slug(db, data["slug"], exclude_id=event.id)
    if "external_links" in data:
        data["external_links"] = [link.model_dump() for link in payload.external_links or []]

    for field, value in data.items():
        setattr(event, field, value)
    _check_event_dates(event)

    db.commit()
    return get_admin_event(db, event.id)


def archive_admin_event(db: Session, event_id: int) -> Event:
    event = get_admin_event(db, event_id)
    event.status = EventStatus.archived
    db.commit()
    return get_admin_event(db, event.id)


def set_event_published(db: Session, event_id: int, published: bool) -> Event:
    event = get_admin_event(db, event_id)
    event.status = EventStatus.published if published else EventStatus.draft
    db.commit()
    return get_admin_event(db, event.id)


def create_ticket_type(
    db: Session, event_id: int, payload: TicketTypeCreate
) -> TicketType:
    event = get_admin_event(db, event_id)
    if event.status == EventStatus.archived:
        raise APIError(400, "bad_request", "Нельзя менять архивное событие")

    ticket_type = TicketType(
        event_id=event.id,
        name=payload.name,
        price_kopecks=payload.price_kopecks,
        quantity_total=payload.quantity_total,
        per_order_limit=payload.per_order_limit,
        sales_start=as_utc(payload.sales_start),
        sales_end=as_utc(payload.sales_end),
    )
    db.add(ticket_type)
    db.commit()
    db.refresh(ticket_type)
    return ticket_type


def get_ticket_type(db: Session, ticket_type_id: int) -> TicketType:
    ticket_type = db.get(TicketType, ticket_type_id)
    if ticket_type is None:
        raise APIError(404, "not_found", "Тип билета не найден")
    return ticket_type


def update_ticket_type(
    db: Session, ticket_type_id: int, payload: TicketTypeUpdate
) -> TicketType:
    ticket_type = get_ticket_type(db, ticket_type_id)
    data = payload.model_dump(exclude_unset=True)
    if "sales_start" in data:
        data["sales_start"] = as_utc(data["sales_start"])
    if "sales_end" in data:
        data["sales_end"] = as_utc(data["sales_end"])

    for field, value in data.items():
        setattr(ticket_type, field, value)
    db.commit()
    db.refresh(ticket_type)
    return ticket_type


def delete_ticket_type(db: Session, ticket_type_id: int) -> None:
    ticket_type = get_ticket_type(db, ticket_type_id)
    tickets_count = int(
        db.scalar(
            select(func.count()).select_from(Ticket).where(
                Ticket.ticket_type_id == ticket_type.id
            )
        )
        or 0
    )
    if (
        tickets_count > 0
        or ticket_type.quantity_sold > 0
        or ticket_type.quantity_reserved > 0
    ):
        raise APIError(
            409,
            "ticket_type_in_use",
            "Нельзя удалить тип билета, по которому есть продажи или резервы",
        )
    db.delete(ticket_type)
    db.commit()


def _order_load_options():
    return (
        selectinload(Order.tickets).selectinload(Ticket.ticket_type),
        selectinload(Order.tickets).selectinload(Ticket.event),
    )


def list_admin_orders(
    db: Session,
    *,
    status: OrderStatus | None,
    event_id: int | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[Order], int]:
    stmt = select(Order).options(*_order_load_options())
    if status is not None:
        stmt = stmt.where(Order.status == status)
    if event_id is not None:
        stmt = stmt.where(Order.event_id == event_id)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Order.number.ilike(pattern),
                Order.buyer_email.ilike(pattern),
                Order.buyer_name.ilike(pattern),
            )
        )

    total = int(
        db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    )
    rows = db.scalars(
        stmt.order_by(Order.created_at.desc(), Order.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(rows), total


def get_admin_order(db: Session, order_id: int) -> Order:
    order = db.scalar(
        select(Order).options(*_order_load_options()).where(Order.id == order_id)
    )
    if order is None:
        raise APIError(404, "not_found", "Заказ не найден")
    return order


def _lock_ticket_types(db: Session, ids: list[int]) -> dict[int, TicketType]:
    if not ids:
        return {}
    rows = db.scalars(
        select(TicketType)
        .where(TicketType.id.in_(ids))
        .order_by(TicketType.id)
        .with_for_update()
    ).all()
    return {row.id: row for row in rows}


def _order_quantities(order: Order) -> list[tuple[int, int]]:
    quantities: list[tuple[int, int]] = []
    for item in order.items or []:
        try:
            quantities.append((int(item["ticket_type_id"]), int(item["quantity"])))
        except (KeyError, TypeError, ValueError):
            continue
    return quantities


def refund_order(db: Session, order_id: int) -> Order:
    order = db.scalar(select(Order).where(Order.id == order_id).with_for_update())
    if order is None:
        raise APIError(404, "not_found", "Заказ не найден")
    if order.status != OrderStatus.paid:
        raise APIError(
            400,
            "refund_not_allowed",
            "Возврат возможен только для оплаченного заказа",
        )

    quantities = _order_quantities(order)
    locked = _lock_ticket_types(db, sorted({tid for tid, _ in quantities}))

    for ticket_type_id, quantity in quantities:
        ticket_type = locked.get(ticket_type_id)
        if ticket_type is not None:
            ticket_type.quantity_sold = max(ticket_type.quantity_sold - quantity, 0)

    tickets = db.scalars(select(Ticket).where(Ticket.order_id == order.id)).all()
    for ticket in tickets:
        ticket.status = TicketStatus.canceled

    order.status = OrderStatus.refunded
    db.commit()

    # Notifications are best-effort and must never break the refund itself.
    from app.services.notifications import send_refund_notification

    refreshed = get_admin_order(db, order.id)
    send_refund_notification(db, refreshed)
    return refreshed


def check_in_ticket(db: Session, code: str, admin_id: int) -> dict[str, Any]:
    ticket = db.scalar(
        select(Ticket)
        .options(
            selectinload(Ticket.event),
            selectinload(Ticket.ticket_type),
            selectinload(Ticket.order),
        )
        .where(Ticket.code == code.strip())
    )
    if ticket is None:
        return {"result": "invalid", "ticket": None, "event": None}

    if ticket.status == TicketStatus.canceled:
        return {"result": "canceled", "ticket": ticket, "event": ticket.event}

    if ticket.status == TicketStatus.used:
        return {"result": "already_used", "ticket": ticket, "event": ticket.event}

    ticket.status = TicketStatus.used
    ticket.used_at = utcnow()
    ticket.used_by_admin_id = admin_id
    db.commit()
    db.refresh(ticket)
    return {"result": "ok", "ticket": ticket, "event": ticket.event}


def _range_start(value: datetime | None, default_days: int = 30) -> datetime:
    if value is None:
        return utcnow() - timedelta(days=default_days)
    return as_utc(value) or utcnow()


def _range_end(value: datetime | None) -> datetime:
    if value is None:
        return utcnow()
    return as_utc(value) or utcnow()


def analytics_overview(
    db: Session,
    *,
    date_from: datetime | None,
    date_to: datetime | None,
) -> AnalyticsOverview:
    start = _range_start(date_from)
    end = _range_end(date_to)
    if start > end:
        raise APIError(400, "bad_request", "from не может быть позже to")

    orders_created = int(
        db.scalar(
            select(func.count())
            .select_from(Order)
            .where(Order.created_at >= start, Order.created_at <= end)
        )
        or 0
    )

    paid_filter = (
        Order.status == OrderStatus.paid,
        Order.paid_at.is_not(None),
        Order.paid_at >= start,
        Order.paid_at <= end,
    )
    orders_paid = int(
        db.scalar(select(func.count()).select_from(Order).where(*paid_filter)) or 0
    )
    revenue = int(
        db.scalar(select(func.coalesce(func.sum(Order.total_kopecks), 0)).where(*paid_filter))
        or 0
    )

    ticket_stats = db.execute(
        select(
            TicketType.price_kopecks,
            func.count(Ticket.id),
        )
        .join(Ticket, Ticket.ticket_type_id == TicketType.id)
        .join(Order, Ticket.order_id == Order.id)
        .where(
            *paid_filter,
            Ticket.status != TicketStatus.canceled,
        )
        .group_by(TicketType.price_kopecks)
    ).all()

    tickets_sold = sum(int(count) for price, count in ticket_stats if price > 0)
    registrations = sum(int(count) for price, count in ticket_stats if price == 0)

    checkins = int(
        db.scalar(
            select(func.count())
            .select_from(Ticket)
            .where(
                Ticket.status == TicketStatus.used,
                Ticket.used_at.is_not(None),
                Ticket.used_at >= start,
                Ticket.used_at <= end,
            )
        )
        or 0
    )

    revenue_rows = db.execute(
        select(
            func.date(Order.paid_at).label("day"),
            func.coalesce(func.sum(Order.total_kopecks), 0),
        )
        .where(*paid_filter)
        .group_by(func.date(Order.paid_at))
        .order_by(func.date(Order.paid_at))
    ).all()

    ticket_rows = db.execute(
        select(
            func.date(Order.paid_at).label("day"),
            func.count(Ticket.id),
        )
        .join(Ticket, Ticket.order_id == Order.id)
        .where(*paid_filter, Ticket.status != TicketStatus.canceled)
        .group_by(func.date(Order.paid_at))
    ).all()

    by_day: dict[str, SalesByDay] = {}
    for day, amount in revenue_rows:
        key = str(day)
        by_day[key] = SalesByDay(
            date=key, revenue_kopecks=int(amount or 0), tickets=0
        )
    for day, count in ticket_rows:
        key = str(day)
        entry = by_day.setdefault(
            key, SalesByDay(date=key, revenue_kopecks=0, tickets=0)
        )
        entry.tickets = int(count or 0)

    ticket_counts = (
        select(
            Order.event_id.label("event_id"),
            func.count(Ticket.id).label("tickets"),
        )
        .join(Ticket, Ticket.order_id == Order.id)
        .where(*paid_filter, Ticket.status != TicketStatus.canceled)
        .group_by(Order.event_id)
        .subquery()
    )
    top_rows = db.execute(
        select(
            Event.id,
            Event.title,
            func.coalesce(ticket_counts.c.tickets, 0),
            func.coalesce(func.sum(Order.total_kopecks), 0).label("revenue"),
        )
        .join(Order, Order.event_id == Event.id)
        .outerjoin(ticket_counts, ticket_counts.c.event_id == Event.id)
        .where(*paid_filter)
        .group_by(Event.id, Event.title, ticket_counts.c.tickets)
        .order_by(func.coalesce(func.sum(Order.total_kopecks), 0).desc())
        .limit(5)
    ).all()

    top_events = [
        TopEvent(
            event_id=row[0],
            title=row[1],
            tickets=int(row[2] or 0),
            revenue_kopecks=int(row[3] or 0),
        )
        for row in top_rows
    ]

    return AnalyticsOverview(
        revenue_kopecks=revenue,
        orders_created=orders_created,
        orders_paid=orders_paid,
        tickets_sold=int(tickets_sold),
        registrations=int(registrations),
        checkins=checkins,
        conversion=(orders_paid / orders_created) if orders_created else 0.0,
        sales_by_day=sorted(by_day.values(), key=lambda item: item.date),
        top_events=top_events,
    )


def list_admin_pages(
    db: Session,
    *,
    status: PageStatus | None,
    q: str | None,
    page: int,
    page_size: int,
) -> tuple[list[Page], int]:
    stmt = select(Page)
    if status is not None:
        stmt = stmt.where(Page.status == status)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(or_(Page.slug.ilike(pattern), Page.title.ilike(pattern)))

    total = int(
        db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    )
    rows = db.scalars(
        stmt.order_by(Page.updated_at.desc(), Page.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(rows), total


def get_admin_page(db: Session, slug: str) -> Page:
    page = db.scalar(select(Page).where(Page.slug == slug))
    if page is None:
        raise APIError(404, "not_found", "Страница не найдена")
    return page


def _ensure_unique_page_slug(
    db: Session, slug: str, *, exclude_id: int | None = None
) -> None:
    stmt = select(Page.id).where(Page.slug == slug)
    if exclude_id is not None:
        stmt = stmt.where(Page.id != exclude_id)
    if db.scalar(stmt) is not None:
        raise APIError(409, "slug_taken", "Страница с таким slug уже существует")


def create_admin_page(db: Session, payload: PageCreate) -> Page:
    _ensure_unique_page_slug(db, payload.slug)
    page = Page(**payload.model_dump())
    db.add(page)
    db.commit()
    db.refresh(page)
    return page


def update_admin_page(db: Session, slug: str, payload: PageUpdate) -> Page:
    page = get_admin_page(db, slug)
    data = payload.model_dump(exclude_unset=True)
    if "slug" in data:
        _ensure_unique_page_slug(db, data["slug"], exclude_id=page.id)
    for field, value in data.items():
        setattr(page, field, value)
    db.commit()
    db.refresh(page)
    return page


def delete_admin_page(db: Session, slug: str) -> None:
    page = get_admin_page(db, slug)
    db.delete(page)
    db.commit()


def utc_today() -> datetime:
    """Small helper used in tests and analytics callers."""

    return datetime.now(UTC)
