"""Admin CMS, orders, check-in, analytics, media and notification endpoints."""

from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import func, select

from app.api.deps import AdminUser, DbSession, Pagination, require_admin
from app.config import settings
from app.errors import APIError
from app.models import Media, NotificationLog
from app.models.enums import (
    EventStatus,
    EventType,
    NotificationChannel,
    NotificationStatus,
    OrderStatus,
    PageStatus,
)
from app.schemas.admin import (
    AdminOrderOut,
    AnalyticsOverview,
    CheckInIn,
    CheckInOut,
    EventAdminCreate,
    EventAdminUpdate,
    MediaOut,
    NotificationLogOut,
    PageCreate,
    PageUpdate,
    TicketTypeAdminOut,
    TicketTypeCreate,
    TicketTypeUpdate,
)
from app.schemas.common import Page
from app.schemas.event import EventDetail
from app.schemas.page import PageOut
from app.services import admin as admin_service

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_admin)],
)

ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
MAX_MEDIA_BYTES = 10 * 1024 * 1024


def _media_root() -> Path:
    root = Path(settings.media_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


# ---------------------------------------------------------------------------
# Events
# ---------------------------------------------------------------------------


@router.get("/events", response_model=Page[EventDetail])
def list_events(
    db: DbSession,
    pages: Pagination,
    status: EventStatus | None = None,
    type: EventType | None = None,
    q: str | None = None,
) -> Page[EventDetail]:
    page, page_size = pages
    events, total = admin_service.list_admin_events(
        db, status=status, type_=type, q=q, page=page, page_size=page_size
    )
    return Page[EventDetail](
        items=[EventDetail.model_validate(event) for event in events],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/events", response_model=EventDetail, status_code=201)
def create_event(payload: EventAdminCreate, db: DbSession) -> EventDetail:
    return EventDetail.model_validate(admin_service.create_admin_event(db, payload))


@router.get("/events/{event_id}", response_model=EventDetail)
def get_event(event_id: int, db: DbSession) -> EventDetail:
    return EventDetail.model_validate(admin_service.get_admin_event(db, event_id))


@router.patch("/events/{event_id}", response_model=EventDetail)
def update_event(
    event_id: int, payload: EventAdminUpdate, db: DbSession
) -> EventDetail:
    return EventDetail.model_validate(
        admin_service.update_admin_event(db, event_id, payload)
    )


@router.delete("/events/{event_id}", response_model=EventDetail)
def archive_event(event_id: int, db: DbSession) -> EventDetail:
    return EventDetail.model_validate(admin_service.archive_admin_event(db, event_id))


@router.post("/events/{event_id}/publish", response_model=EventDetail)
def publish_event(event_id: int, db: DbSession) -> EventDetail:
    return EventDetail.model_validate(
        admin_service.set_event_published(db, event_id, True)
    )


@router.post("/events/{event_id}/unpublish", response_model=EventDetail)
def unpublish_event(event_id: int, db: DbSession) -> EventDetail:
    return EventDetail.model_validate(
        admin_service.set_event_published(db, event_id, False)
    )


# ---------------------------------------------------------------------------
# Ticket types
# ---------------------------------------------------------------------------


@router.post(
    "/events/{event_id}/ticket-types",
    response_model=TicketTypeAdminOut,
    status_code=201,
)
def create_ticket_type(
    event_id: int, payload: TicketTypeCreate, db: DbSession
) -> TicketTypeAdminOut:
    return TicketTypeAdminOut.model_validate(
        admin_service.create_ticket_type(db, event_id, payload)
    )


@router.patch("/ticket-types/{ticket_type_id}", response_model=TicketTypeAdminOut)
def update_ticket_type(
    ticket_type_id: int, payload: TicketTypeUpdate, db: DbSession
) -> TicketTypeAdminOut:
    return TicketTypeAdminOut.model_validate(
        admin_service.update_ticket_type(db, ticket_type_id, payload)
    )


@router.delete("/ticket-types/{ticket_type_id}", status_code=204)
def delete_ticket_type(ticket_type_id: int, db: DbSession) -> None:
    admin_service.delete_ticket_type(db, ticket_type_id)


# ---------------------------------------------------------------------------
# Orders and check-in
# ---------------------------------------------------------------------------


@router.get("/orders", response_model=Page[AdminOrderOut])
def list_orders(
    db: DbSession,
    pages: Pagination,
    status: OrderStatus | None = None,
    event_id: int | None = None,
    q: str | None = None,
) -> Page[AdminOrderOut]:
    page, page_size = pages
    orders, total = admin_service.list_admin_orders(
        db,
        status=status,
        event_id=event_id,
        q=q,
        page=page,
        page_size=page_size,
    )
    return Page[AdminOrderOut](
        items=[AdminOrderOut.model_validate(order) for order in orders],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/orders/{order_id}", response_model=AdminOrderOut)
def get_order(order_id: int, db: DbSession) -> AdminOrderOut:
    return AdminOrderOut.model_validate(admin_service.get_admin_order(db, order_id))


@router.post("/orders/{order_id}/refund", response_model=AdminOrderOut)
def refund_order(order_id: int, db: DbSession) -> AdminOrderOut:
    return AdminOrderOut.model_validate(admin_service.refund_order(db, order_id))


@router.post("/check-in", response_model=CheckInOut)
def check_in(payload: CheckInIn, db: DbSession, admin: AdminUser) -> CheckInOut:
    return CheckInOut.model_validate(
        admin_service.check_in_ticket(db, payload.code, admin.id)
    )


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------


@router.get("/analytics/overview", response_model=AnalyticsOverview)
def analytics_overview(
    db: DbSession,
    date_from: Annotated[
        datetime | None, Query(alias="from", description="ISO 8601, включительно")
    ] = None,
    date_to: Annotated[
        datetime | None, Query(alias="to", description="ISO 8601, включительно")
    ] = None,
) -> AnalyticsOverview:
    return admin_service.analytics_overview(
        db, date_from=date_from, date_to=date_to
    )


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------


@router.get("/pages", response_model=Page[PageOut])
def list_pages(
    db: DbSession,
    pages: Pagination,
    status: PageStatus | None = None,
    q: str | None = None,
) -> Page[PageOut]:
    page, page_size = pages
    rows, total = admin_service.list_admin_pages(
        db, status=status, q=q, page=page, page_size=page_size
    )
    return Page[PageOut](
        items=[PageOut.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/pages", response_model=PageOut, status_code=201)
def create_page(payload: PageCreate, db: DbSession) -> PageOut:
    return PageOut.model_validate(admin_service.create_admin_page(db, payload))


@router.get("/pages/{slug}", response_model=PageOut)
def get_page(slug: str, db: DbSession) -> PageOut:
    return PageOut.model_validate(admin_service.get_admin_page(db, slug))


@router.patch("/pages/{slug}", response_model=PageOut)
def update_page(slug: str, payload: PageUpdate, db: DbSession) -> PageOut:
    return PageOut.model_validate(admin_service.update_admin_page(db, slug, payload))


@router.delete("/pages/{slug}", status_code=204)
def delete_page(slug: str, db: DbSession) -> None:
    admin_service.delete_admin_page(db, slug)


# ---------------------------------------------------------------------------
# Media
# ---------------------------------------------------------------------------


@router.get("/media", response_model=list[MediaOut])
def list_media(db: DbSession) -> list[MediaOut]:
    rows = db.scalars(select(Media).order_by(Media.created_at.desc(), Media.id.desc())).all()
    return [MediaOut.model_validate(row) for row in rows]


@router.post("/media", response_model=MediaOut, status_code=201)
async def upload_media(
    db: DbSession,
    file: Annotated[UploadFile, File(...)],
    alt: Annotated[str, Form()] = "",
) -> MediaOut:
    content_type = (file.content_type or "").lower()
    extension = ALLOWED_IMAGE_TYPES.get(content_type)
    if extension is None:
        raise APIError(
            400,
            "unsupported_media_type",
            "Допустимы только изображения JPEG, PNG или WebP",
        )

    content = await file.read(MAX_MEDIA_BYTES + 1)
    if len(content) > MAX_MEDIA_BYTES:
        raise APIError(400, "file_too_large", "Файл не должен превышать 10 МБ")
    if not content:
        raise APIError(400, "empty_file", "Файл пустой")

    filename = f"{uuid.uuid4().hex}{extension}"
    destination = _media_root() / filename
    destination.write_bytes(content)

    media = Media(url=f"/media/{filename}", alt=alt[:500])
    db.add(media)
    db.commit()
    db.refresh(media)
    return MediaOut.model_validate(media)


@router.delete("/media/{media_id}", status_code=204)
def delete_media(media_id: int, db: DbSession) -> None:
    _delete_media(db, media_id)


@router.delete("/media", status_code=204)
def delete_media_by_query(
    db: DbSession,
    media_id: Annotated[int, Query(alias="id", ge=1)],
) -> None:
    _delete_media(db, media_id)


def _delete_media(db: DbSession, media_id: int) -> None:
    media = db.get(Media, media_id)
    if media is None:
        raise APIError(404, "not_found", "Файл не найден")

    filename = Path(media.url).name
    target = _media_root() / filename
    try:
        target.unlink(missing_ok=True)
    except OSError:
        pass
    db.delete(media)
    db.commit()


# ---------------------------------------------------------------------------
# Notification log
# ---------------------------------------------------------------------------


@router.get("/notifications", response_model=Page[NotificationLogOut])
def list_notifications(
    db: DbSession,
    pages: Pagination,
    channel: NotificationChannel | None = None,
    status: NotificationStatus | None = None,
    order_id: int | None = None,
) -> Page[NotificationLogOut]:
    page, page_size = pages
    stmt = select(NotificationLog)
    if channel is not None:
        stmt = stmt.where(NotificationLog.channel == channel)
    if status is not None:
        stmt = stmt.where(NotificationLog.status == status)
    if order_id is not None:
        stmt = stmt.where(NotificationLog.order_id == order_id)

    total = int(
        db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    )
    rows = db.scalars(
        stmt.order_by(NotificationLog.created_at.desc(), NotificationLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return Page[NotificationLogOut](
        items=[NotificationLogOut.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )
