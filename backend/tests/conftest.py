"""Pytest configuration: disposable PostgreSQL server and shared fixtures.

The models use PostgreSQL ``JSONB`` and the seat-reservation logic relies on
``SELECT ... FOR UPDATE``; therefore tests run against a real PostgreSQL server.
If ``TEST_DATABASE_URL`` is not provided, the bundled ``pgserver`` package starts
a temporary local cluster (PostgreSQL binaries are shipped with the wheel).
"""

from __future__ import annotations

import os
import tempfile
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

RUNTIME_DIR = Path("/tmp/opencode")
RUNTIME_DIR.mkdir(parents=True, exist_ok=True)

if not os.environ.get("TEST_DATABASE_URL"):
    try:
        from pgserver import get_server
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise RuntimeError(
            "Tests need PostgreSQL. Set TEST_DATABASE_URL or install "
            "requirements-dev.txt (pgserver)."
        ) from exc

    pgdata = Path(tempfile.mkdtemp(prefix="vorota-pg-", dir=RUNTIME_DIR))
    _pg_server = get_server(pgdata, cleanup_mode="delete")
    _uri = _pg_server.get_uri(database="postgres")
    os.environ["DATABASE_URL"] = _uri.replace("postgresql://", "postgresql+psycopg://", 1)
else:
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]

os.environ.setdefault("PAYMENT_PROVIDER", "mock")
os.environ["SMTP_HOST"] = ""
os.environ["MEDIA_DIR"] = str(RUNTIME_DIR / "vorota-test-media")

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.db import SessionLocal, engine
from app.main import app
from app.models import Base, Event, Page, TicketType, User
from app.models.enums import (
    EventStatus,
    EventType,
    PageStatus,
    UserRole,
)
from app.rate_limit import limiter
from app.services.security import create_access_token, hash_password
from app.services.time import utcnow

# Rate limits are covered by the framework; tests should not trip them.
limiter.enabled = False


@pytest.fixture(autouse=True)
def reset_database() -> Any:
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield


@pytest.fixture
def db() -> Any:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client() -> Any:
    test_client = TestClient(app)
    try:
        yield test_client
    finally:
        test_client.close()


def _headers_for(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user)}"}


@pytest.fixture
def admin_user(db: Session) -> User:
    user = User(
        email="admin-test@vorota.local",
        password_hash=hash_password("AdminTest123!"),
        name="Тестовый администратор",
        role=UserRole.admin,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def visitor_user(db: Session) -> User:
    user = User(
        email="visitor-test@example.com",
        password_hash=hash_password("VisitorTest123!"),
        name="Тестовый посетитель",
        role=UserRole.visitor,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def other_user(db: Session) -> User:
    user = User(
        email="other-test@example.com",
        password_hash=hash_password("OtherTest123!"),
        name="Другой посетитель",
        role=UserRole.visitor,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def admin_headers(admin_user: User) -> dict[str, str]:
    return _headers_for(admin_user)


@pytest.fixture
def visitor_headers(visitor_user: User) -> dict[str, str]:
    return _headers_for(visitor_user)


@pytest.fixture
def other_headers(other_user: User) -> dict[str, str]:
    return _headers_for(other_user)


TicketTypeSpec = dict[str, Any]


@pytest.fixture
def event_factory(db: Session) -> Callable[..., Event]:
    """Create a published event with optional ticket types in one call."""

    def make(
        *,
        slug: str = "test-event",
        title: str = "Тестовое событие",
        type_: EventType = EventType.lecture,
        status: EventStatus = EventStatus.published,
        date_start: datetime | None = None,
        date_end: datetime | None = None,
        ticket_types: list[TicketTypeSpec] | None = None,
        **overrides: Any,
    ) -> Event:
        start = date_start or (utcnow() + timedelta(days=10))
        end = date_end
        event = Event(
            slug=slug,
            title=title,
            type=type_,
            description_html="<p>Описание тестового события.</p>",
            cover_url="https://picsum.photos/seed/test/1200/800",
            gallery_urls=[],
            venue="Арт-пространство «Ворота»",
            address="Калининград, ул. Литовский вал, 61",
            date_start=start,
            date_end=end,
            age_limit="12+",
            status=status,
            external_links=[],
            **overrides,
        )
        db.add(event)
        db.flush()

        for spec in ticket_types or []:
            db.add(
                TicketType(
                    event_id=event.id,
                    name=spec.get("name", "Входной"),
                    price_kopecks=spec.get("price_kopecks", 50000),
                    quantity_total=spec.get("quantity_total", 50),
                    quantity_sold=spec.get("quantity_sold", 0),
                    quantity_reserved=spec.get("quantity_reserved", 0),
                    per_order_limit=spec.get("per_order_limit", 6),
                    sales_start=spec.get("sales_start"),
                    sales_end=spec.get("sales_end", end or start),
                )
            )

        db.commit()
        db.refresh(event)
        return event

    return make


@pytest.fixture
def ticket_type_factory(db: Session) -> Callable[..., TicketType]:
    def make(
        event: Event,
        *,
        name: str = "Входной",
        price_kopecks: int = 50000,
        quantity_total: int | None = 50,
        quantity_sold: int = 0,
        quantity_reserved: int = 0,
        per_order_limit: int = 6,
        sales_start: datetime | None = None,
        sales_end: datetime | None = None,
    ) -> TicketType:
        ticket_type = TicketType(
            event_id=event.id,
            name=name,
            price_kopecks=price_kopecks,
            quantity_total=quantity_total,
            quantity_sold=quantity_sold,
            quantity_reserved=quantity_reserved,
            per_order_limit=per_order_limit,
            sales_start=sales_start,
            sales_end=sales_end or (event.date_end or event.date_start),
        )
        db.add(ticket_type)
        db.commit()
        db.refresh(ticket_type)
        return ticket_type

    return make


@pytest.fixture
def page_factory(db: Session) -> Callable[..., Page]:
    def make(
        *,
        slug: str = "about-test",
        title: str = "Страница",
        status: PageStatus = PageStatus.published,
        content_html: str = "<p>Текст страницы.</p>",
    ) -> Page:
        page = Page(
            slug=slug,
            title=title,
            content_html=content_html,
            status=status,
        )
        db.add(page)
        db.commit()
        db.refresh(page)
        return page

    return make


def order_payload(
    event: Event,
    ticket_type: TicketType,
    *,
    quantity: int = 1,
    email: str = "buyer@example.com",
    name: str = "Иван Покупатель",
) -> dict[str, Any]:
    return {
        "event_id": event.id,
        "items": [{"ticket_type_id": ticket_type.id, "quantity": quantity}],
        "buyer": {"name": name, "email": email, "phone": "+7 921 000-00-00"},
        "consent": True,
    }


@pytest.fixture
def payload_factory() -> Callable[..., dict[str, Any]]:
    return order_payload

