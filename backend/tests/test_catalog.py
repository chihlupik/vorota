"""Public catalogue, filters, sorting, details and CMS page tests."""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient

from app.models.enums import EventStatus, EventType, PageStatus
from app.services.time import utcnow

API = "/api/v1"


def test_catalog_filters_by_type_and_search(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    event_factory(
        slug="lecture-one",
        title="Лекция о фотографии",
        type_=EventType.lecture,
        ticket_types=[{"name": "Входной", "price_kopecks": 50000}],
    )
    event_factory(
        slug="concert-one",
        title="Вечер джаза",
        type_=EventType.concert,
        ticket_types=[{"name": "Входной", "price_kopecks": 70000}],
    )

    by_type = client.get(f"{API}/events", params={"type": "lecture"})
    assert by_type.status_code == 200
    assert by_type.json()["total"] == 1
    assert by_type.json()["items"][0]["slug"] == "lecture-one"

    by_search = client.get(f"{API}/events", params={"q": "джаз"})
    assert by_search.status_code == 200
    assert by_search.json()["total"] == 1
    assert by_search.json()["items"][0]["title"] == "Вечер джаза"


def test_catalog_treats_blank_filters_as_omitted(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    event_factory(
        slug="blank-filters",
        title="Событие с пустыми фильтрами",
        ticket_types=[{"name": "Входной", "price_kopecks": 10000}],
    )

    response = client.get(
        f"{API}/events",
        params={
            "type": "",
            "price": "",
            "q": "",
            "date_from": "",
            "date_to": "",
            "sort": "date_asc",
        },
    )

    assert response.status_code == 200
    assert response.json()["total"] == 1
    assert response.json()["items"][0]["slug"] == "blank-filters"


def test_catalog_price_filter_and_sorting(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    event_factory(
        slug="free-entry",
        title="Свободный вход",
        type_=EventType.exhibition,
        ticket_types=[],
    )
    event_factory(
        slug="cheap-event",
        title="Дешёвое событие",
        ticket_types=[{"name": "Входной", "price_kopecks": 10000}],
    )
    event_factory(
        slug="expensive-event",
        title="Дорогое событие",
        ticket_types=[{"name": "Входной", "price_kopecks": 90000}],
    )

    free = client.get(f"{API}/events", params={"price": "free"}).json()
    assert free["total"] == 1
    assert free["items"][0]["slug"] == "free-entry"
    assert free["items"][0]["is_free"] is True
    assert free["items"][0]["min_price_kopecks"] is None

    paid = client.get(f"{API}/events", params={"price": "paid"}).json()
    assert paid["total"] == 2

    sorted_by_price = client.get(f"{API}/events", params={"sort": "price_asc"}).json()
    assert [item["slug"] for item in sorted_by_price["items"]] == [
        "cheap-event",
        "expensive-event",
        "free-entry",
    ]


def test_catalog_date_filter_and_invalid_range(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    now = utcnow()
    event_factory(
        slug="near-event",
        title="Скоро",
        date_start=now + timedelta(days=5),
        ticket_types=[{"name": "Входной", "price_kopecks": 10000}],
    )
    event_factory(
        slug="far-event",
        title="Далеко",
        date_start=now + timedelta(days=60),
        ticket_types=[{"name": "Входной", "price_kopecks": 10000}],
    )

    filtered = client.get(
        f"{API}/events",
        params={
            "date_from": (now + timedelta(days=1)).isoformat(),
            "date_to": (now + timedelta(days=10)).isoformat(),
        },
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["items"][0]["slug"] == "near-event"

    invalid = client.get(
        f"{API}/events",
        params={
            "date_from": (now + timedelta(days=10)).isoformat(),
            "date_to": now.isoformat(),
        },
    )
    assert invalid.status_code == 400


def test_event_detail_exposes_quantity_left_and_sales_active(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    event_factory(
        slug="availability",
        title="Событие с местами",
        ticket_types=[
            {
                "name": "Входной",
                "price_kopecks": 45000,
                "quantity_total": 10,
                "quantity_sold": 3,
                "quantity_reserved": 2,
            }
        ],
    )

    response = client.get(f"{API}/events/availability")

    assert response.status_code == 200
    ticket_type = response.json()["ticket_types"][0]
    assert ticket_type["quantity_left"] == 5
    assert ticket_type["sales_active"] is True
    assert response.json()["external_links"] == []


def test_event_detail_hides_draft_events(
    client: TestClient,
    event_factory: Callable[..., Any],
) -> None:
    event_factory(slug="draft-event", status=EventStatus.draft, ticket_types=[])

    response = client.get(f"{API}/events/draft-event")

    assert response.status_code == 404


def test_pages_return_only_published(
    client: TestClient,
    page_factory: Callable[..., Any],
) -> None:
    page_factory(
        slug="about",
        title="О нас",
        content_html="<p>История «Ворот» с 2013 года.</p>",
    )
    page_factory(
        slug="draft-page",
        title="Черновик",
        status=PageStatus.draft,
    )

    published = client.get(f"{API}/pages/about")
    assert published.status_code == 200
    assert published.json()["title"] == "О нас"
    assert "2013" in published.json()["content_html"]

    draft = client.get(f"{API}/pages/draft-page")
    assert draft.status_code == 404
