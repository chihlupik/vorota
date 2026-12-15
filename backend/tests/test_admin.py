"""Admin check-in, analytics, order filters and CMS workflow tests."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi.testclient import TestClient

from app.models.enums import EventType
from app.services.time import utcnow

API = "/api/v1"


def _make_free_order(
    client: TestClient,
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
    *,
    slug: str,
    price: int = 0,
    quantity: int = 1,
) -> dict[str, Any]:
    event = event_factory(
        slug=slug,
        ticket_types=[
            {
                "name": "Регистрация" if price == 0 else "Входной",
                "price_kopecks": price,
                "quantity_total": 20,
            }
        ],
    )
    ticket_type = event.ticket_types[0]
    response = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=quantity),
    )
    assert response.status_code == 201
    return response.json()


def test_check_in_flow_ok_already_used_and_invalid(
    client: TestClient,
    admin_headers: dict[str, str],
    visitor_headers: dict[str, str],
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    order = _make_free_order(
        client,
        event_factory,
        payload_factory,
        slug="check-in-event",
    )
    code = order["tickets"][0]["code"]

    first = client.post(
        f"{API}/admin/check-in",
        headers=admin_headers,
        json={"code": code},
    )
    assert first.status_code == 200
    assert first.json()["result"] == "ok"
    assert first.json()["ticket"]["status"] == "used"
    assert first.json()["event"]["id"] == order["event_id"]

    second = client.post(
        f"{API}/admin/check-in",
        headers=admin_headers,
        json={"code": code},
    )
    assert second.status_code == 200
    assert second.json()["result"] == "already_used"
    assert second.json()["ticket"]["used_at"] is not None

    invalid = client.post(
        f"{API}/admin/check-in",
        headers=admin_headers,
        json={"code": "not-a-real-ticket-code"},
    )
    assert invalid.status_code == 200
    assert invalid.json()["result"] == "invalid"
    assert invalid.json()["ticket"] is None

    forbidden = client.post(
        f"{API}/admin/check-in",
        headers=visitor_headers,
        json={"code": code},
    )
    assert forbidden.status_code == 403


def test_analytics_overview_counts_revenue_tickets_and_days(
    client: TestClient,
    admin_headers: dict[str, str],
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    free_order = _make_free_order(
        client,
        event_factory,
        payload_factory,
        slug="analytics-free",
        price=0,
        quantity=2,
    )

    paid_event = event_factory(
        slug="analytics-paid",
        title="Платное событие для аналитики",
        ticket_types=[{"name": "Входной", "price_kopecks": 70000, "quantity_total": 10}],
    )
    ticket_type = paid_event.ticket_types[0]
    paid_created = client.post(
        f"{API}/orders",
        json=payload_factory(paid_event, ticket_type, quantity=2),
    ).json()
    paid_path = f"/api/v1/payments/mock/{paid_created['payment_id']}"
    client.post(paid_path, data={"action": "pay"}, follow_redirects=False)

    response = client.get(f"{API}/admin/analytics/overview", headers=admin_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["orders_created"] >= 2
    assert body["orders_paid"] >= 2
    assert body["revenue_kopecks"] == 140000
    assert body["tickets_sold"] == 2
    assert body["registrations"] == 2
    assert body["conversion"] > 0
    assert body["sales_by_day"]
    assert sum(day["revenue_kopecks"] for day in body["sales_by_day"]) == 140000
    assert body["top_events"]
    assert any(event["event_id"] == paid_event.id for event in body["top_events"])
    assert free_order["status"] == "paid"


def test_admin_order_list_filters_by_status_and_query(
    client: TestClient,
    admin_headers: dict[str, str],
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    free_order = _make_free_order(
        client,
        event_factory,
        payload_factory,
        slug="admin-orders-free",
    )

    event = event_factory(
        slug="admin-orders-paid",
        ticket_types=[{"name": "Входной", "price_kopecks": 20000, "quantity_total": 5}],
    )
    ticket_type = event.ticket_types[0]
    pending = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    ).json()

    all_orders = client.get(f"{API}/admin/orders", headers=admin_headers)
    assert all_orders.status_code == 200
    assert all_orders.json()["total"] == 2

    paid = client.get(
        f"{API}/admin/orders",
        headers=admin_headers,
        params={"status": "paid"},
    )
    assert paid.status_code == 200
    assert paid.json()["total"] == 1
    assert paid.json()["items"][0]["id"] == free_order["id"]

    found = client.get(
        f"{API}/admin/orders",
        headers=admin_headers,
        params={"q": pending["number"]},
    )
    assert found.status_code == 200
    assert found.json()["total"] == 1
    assert found.json()["items"][0]["number"] == pending["number"]


def test_admin_can_create_and_publish_event(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    now = utcnow()
    payload = {
        "slug": "admin-created-event",
        "title": "Событие из админки",
        "type": EventType.lecture.value,
        "description_html": "<p>Описание нового события.</p>",
        "cover_url": "https://picsum.photos/seed/admin/1200/800",
        "venue": "Арт-пространство «Ворота»",
        "address": "Калининград, ул. Литовский вал, 61",
        "date_start": now.isoformat(),
        "age_limit": "12+",
        "external_links": [],
    }

    created = client.post(f"{API}/admin/events", headers=admin_headers, json=payload)
    assert created.status_code == 201
    assert created.json()["status"] == "draft"

    hidden = client.get(f"{API}/events/admin-created-event")
    assert hidden.status_code == 404

    published = client.post(
        f"{API}/admin/events/{created.json()['id']}/publish",
        headers=admin_headers,
    )
    assert published.status_code == 200
    assert published.json()["status"] == "published"

    visible = client.get(f"{API}/events/admin-created-event")
    assert visible.status_code == 200
    assert visible.json()["title"] == "Событие из админки"


def test_admin_pages_crud(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    created = client.post(
        f"{API}/admin/pages",
        headers=admin_headers,
        json={
            "slug": "contacts",
            "title": "Контакты",
            "content_html": "<p>Литовский вал, 61</p>",
            "status": "published",
        },
    )
    assert created.status_code == 201

    public = client.get(f"{API}/pages/contacts")
    assert public.status_code == 200

    updated = client.patch(
        f"{API}/admin/pages/contacts",
        headers=admin_headers,
        json={"title": "Контакты и адрес"},
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Контакты и адрес"

    deleted = client.delete(f"{API}/admin/pages/contacts", headers=admin_headers)
    assert deleted.status_code == 204
    assert client.get(f"{API}/pages/contacts").status_code == 404
