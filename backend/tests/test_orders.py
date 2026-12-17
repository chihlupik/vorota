"""Order lifecycle, payments, QR, concurrency and expiry tests."""

from __future__ import annotations

import importlib
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Any
from urllib.parse import urlparse

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.errors import APIError
from app.jobs.scheduler import expire_pending_orders
from app.models import Order, Ticket, TicketType
from app.models.enums import OrderStatus, PaymentProvider
from app.schemas.order import OrderCreate
from app.services.orders import create_order
from app.services.payments import VerifiedPayment
from app.services.time import utcnow

API = "/api/v1"
payments_router_module = importlib.import_module("app.api.payments.router")


def test_free_order_is_paid_immediately_and_creates_ticket(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="free-lecture",
        ticket_types=[
            {
                "name": "Регистрация",
                "price_kopecks": 0,
                "quantity_total": 5,
            }
        ],
    )
    ticket_type = event.ticket_types[0]

    response = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    )

    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "paid"
    assert body["total_kopecks"] == 0
    assert body["paid_at"] is not None
    assert body["expires_at"] is None
    assert body["confirmation_url"] is None
    assert len(body["tickets"]) == 1
    assert body["tickets"][0]["code"]
    assert body["guest_token"]

    db.expire_all()
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_sold == 1
    assert updated.quantity_reserved == 0


def test_paid_order_pending_then_mock_payment_success(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="paid-concert",
        ticket_types=[
            {
                "name": "Входной",
                "price_kopecks": 50000,
                "quantity_total": 10,
            }
        ],
    )
    ticket_type = event.ticket_types[0]

    created = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=2),
    )
    assert created.status_code == 201
    order = created.json()
    assert order["status"] == "pending"
    assert order["total_kopecks"] == 100000
    assert order["payment_provider"] == "mock"
    assert order["payment_id"]
    assert order["confirmation_url"]
    assert order["tickets"] == []

    payment_path = urlparse(order["confirmation_url"]).path
    page = client.get(
        payment_path,
        headers={"Referer": "http://localhost:5173/checkout"},
    )
    assert page.status_code == 200
    assert order["number"] in page.text
    assert 'name="return_origin" value="http://localhost:5173"' in page.text

    paid = client.post(
        payment_path,
        data={"action": "pay", "return_origin": "http://localhost:5173"},
        follow_redirects=False,
    )
    assert paid.status_code == 302
    assert paid.headers["location"].startswith("http://localhost:5173/checkout/result?")

    fetched = client.get(
        f"{API}/orders/{order['id']}",
        params={"token": order["guest_token"]},
    )
    assert fetched.status_code == 200
    fetched_body = fetched.json()
    assert fetched_body["status"] == "paid"
    assert fetched_body["paid_at"] is not None
    assert len(fetched_body["tickets"]) == 2

    db.expire_all()
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_reserved == 0
    assert updated.quantity_sold == 2


def test_mock_payment_rejection_cancels_order_and_releases_seats(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="rejected-order",
        ticket_types=[{"name": "Входной", "price_kopecks": 30000, "quantity_total": 4}],
    )
    ticket_type = event.ticket_types[0]

    order = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=2),
    ).json()

    payment_path = urlparse(order["confirmation_url"]).path
    rejected = client.post(
        payment_path,
        data={"action": "reject", "return_origin": "http://localhost:3000"},
        follow_redirects=False,
    )
    assert rejected.status_code == 302

    fetched = client.get(
        f"{API}/orders/{order['id']}",
        params={"token": order["guest_token"]},
    ).json()
    assert fetched["status"] == "canceled"
    assert fetched["tickets"] == []

    db.expire_all()
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_reserved == 0
    assert updated.quantity_sold == 0


def test_pending_order_cancellation_releases_reserved_seat(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="cancel-pending",
        ticket_types=[{"name": "Входной", "price_kopecks": 25000, "quantity_total": 3}],
    )
    ticket_type = event.ticket_types[0]

    order = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    ).json()

    cancelled = client.post(
        f"{API}/orders/{order['id']}/cancel",
        params={"token": order["guest_token"]},
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "canceled"

    db.expire_all()
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_reserved == 0


def test_ticket_qr_png_is_owner_only(
    client: TestClient,
    event_factory: Callable[..., Any],
    visitor_headers: dict[str, str],
    other_headers: dict[str, str],
    visitor_user: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="qr-event",
        ticket_types=[{"name": "Регистрация", "price_kopecks": 0, "quantity_total": 3}],
    )
    ticket_type = event.ticket_types[0]

    created = client.post(
        f"{API}/orders",
        headers=visitor_headers,
        json=payload_factory(
            event,
            ticket_type,
            quantity=1,
            email=visitor_user.email,
        ),
    )
    assert created.status_code == 201
    order = created.json()
    assert order["user_id"] == visitor_user.id
    ticket_id = order["tickets"][0]["id"]

    qr = client.get(f"{API}/tickets/{ticket_id}/qr.png", headers=visitor_headers)
    assert qr.status_code == 200
    assert qr.headers["content-type"] == "image/png"
    assert qr.content.startswith(b"\x89PNG")

    forbidden = client.get(f"{API}/tickets/{ticket_id}/qr.png", headers=other_headers)
    assert forbidden.status_code == 403


def test_concurrent_purchase_of_last_ticket_returns_409(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="last-ticket",
        ticket_types=[{"name": "Входной", "price_kopecks": 10000, "quantity_total": 1}],
    )
    ticket_type = event.ticket_types[0]
    payload = OrderCreate.model_validate(payload_factory(event, ticket_type, quantity=1))

    barrier = threading.Barrier(2)

    def purchase() -> tuple[str, int | None]:
        with SessionLocal() as session:
            barrier.wait(timeout=5)
            try:
                order = create_order(session, payload, None, "http://testserver/")
                return "created", order.id
            except APIError as exc:
                return "error", exc.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [future.result(timeout=15) for future in [pool.submit(purchase) for _ in range(2)]]

    assert sorted(result[0] for result in results) == ["created", "error"]
    assert [code for kind, code in results if kind == "error"] == [409]

    db.expire_all()
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_total == 1
    assert updated.quantity_reserved == 1

    # The same conflict is surfaced as an HTTP 409 by the public endpoint.
    conflict = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "not_enough_tickets"


def test_expired_pending_order_job_releases_reserved_seats(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="expiring-order",
        ticket_types=[{"name": "Входной", "price_kopecks": 20000, "quantity_total": 2}],
    )
    ticket_type = event.ticket_types[0]

    created = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    ).json()
    assert created["status"] == "pending"

    order = db.get(Order, created["id"])
    assert order is not None
    order.expires_at = utcnow() - timedelta(minutes=1)
    db.commit()

    expire_pending_orders()

    db.expire_all()
    refreshed = db.get(Order, created["id"])
    assert refreshed is not None
    assert refreshed.status == OrderStatus.expired
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_reserved == 0


def test_yookassa_webhook_is_idempotent(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
    monkeypatch: Any,
) -> None:
    event = event_factory(
        slug="webhook-event",
        ticket_types=[{"name": "Входной", "price_kopecks": 60000, "quantity_total": 5}],
    )
    ticket_type = event.ticket_types[0]

    created = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=2),
    ).json()

    order = db.get(Order, created["id"])
    assert order is not None
    order.payment_provider = PaymentProvider.yookassa
    order.payment_id = "yk-test-payment-1"
    order.confirmation_url = None
    db.commit()

    def fake_verify(payment_id: str) -> VerifiedPayment:
        return VerifiedPayment(
            payment_id=payment_id,
            status="succeeded",
            amount_kopecks=order.total_kopecks,
            order_id=order.id,
        )

    monkeypatch.setattr(
        payments_router_module, "verify_yookassa_payment", fake_verify
    )

    webhook_body = {"event": "payment.succeeded", "object": {"id": "yk-test-payment-1"}}
    first = client.post(f"{API}/payments/webhook/yookassa", json=webhook_body)
    seconds = client.post(f"{API}/payments/webhook/yookassa", json=webhook_body)

    assert first.status_code == 200
    assert first.json()["processed"] is True
    assert seconds.status_code == 200
    assert seconds.json()["processed"] is True

    db.expire_all()
    refreshed = db.get(Order, created["id"])
    assert refreshed is not None
    assert refreshed.status == OrderStatus.paid
    ticket_count = db.scalar(
        select(func.count()).select_from(Ticket).where(Ticket.order_id == refreshed.id)
    )
    assert ticket_count == 2
    updated = db.get(TicketType, ticket_type.id)
    assert updated is not None
    assert updated.quantity_sold == 2
    assert updated.quantity_reserved == 0


def test_webhook_rejects_amount_mismatch(
    client: TestClient,
    event_factory: Callable[..., Any],
    db: Any,
    payload_factory: Callable[..., dict[str, Any]],
    monkeypatch: Any,
) -> None:
    event = event_factory(
        slug="webhook-amount",
        ticket_types=[{"name": "Входной", "price_kopecks": 15000, "quantity_total": 5}],
    )
    ticket_type = event.ticket_types[0]
    created = client.post(
        f"{API}/orders",
        json=payload_factory(event, ticket_type, quantity=1),
    ).json()

    order = db.get(Order, created["id"])
    assert order is not None
    order.payment_provider = PaymentProvider.yookassa
    order.payment_id = "yk-test-payment-2"
    db.commit()

    monkeypatch.setattr(
        payments_router_module,
        "verify_yookassa_payment",
        lambda payment_id: VerifiedPayment(
            payment_id=payment_id,
            status="succeeded",
            amount_kopecks=order.total_kopecks + 1,
            order_id=order.id,
        ),
    )

    response = client.post(
        f"{API}/payments/webhook/yookassa",
        json={"event": "payment.succeeded", "object": {"id": "yk-test-payment-2"}},
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "amount_mismatch"


def test_mock_payment_uses_referer_origin_for_any_frontend_host(
    client: TestClient,
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="universal-origin",
        ticket_types=[{"name": "Входной", "price_kopecks": 10000, "quantity_total": 5}],
    )
    order = client.post(
        f"{API}/orders",
        json=payload_factory(event, event.ticket_types[0], quantity=1),
    ).json()
    payment_path = urlparse(order["confirmation_url"]).path

    page = client.get(
        payment_path,
        headers={"Referer": "https://203.0.113.10:8443/checkout?step=1"},
    )
    assert page.status_code == 200
    assert 'name="return_origin" value="https://203.0.113.10:8443"' in page.text

    paid = client.post(
        payment_path,
        data={"action": "pay", "return_origin": "https://203.0.113.10:8443"},
        follow_redirects=False,
    )
    assert paid.status_code == 302
    assert paid.headers["location"].startswith(
        "https://203.0.113.10:8443/checkout/result?order_id="
    )


def test_mock_payment_renders_confirmation_without_http_origin(
    client: TestClient,
    event_factory: Callable[..., Any],
    payload_factory: Callable[..., dict[str, Any]],
) -> None:
    event = event_factory(
        slug="no-origin-result",
        ticket_types=[{"name": "Входной", "price_kopecks": 10000, "quantity_total": 5}],
    )
    order = client.post(
        f"{API}/orders",
        json=payload_factory(event, event.ticket_types[0], quantity=1),
    ).json()
    payment_path = urlparse(order["confirmation_url"]).path

    page = client.get(payment_path, headers={"Referer": "file:///Users/demo/app/index.html"})
    assert page.status_code == 200
    assert 'name="return_origin" value="file://"' in page.text

    for origin in ("file://", ""):
        # Recreate a pending order for each case because paying transitions it.
        current = order if origin == "file://" else client.post(
            f"{API}/orders",
            json=payload_factory(event, event.ticket_types[0], quantity=1),
        ).json()
        current_path = urlparse(current["confirmation_url"]).path
        result = client.post(
            current_path,
            data={"action": "pay", "return_origin": origin},
            follow_redirects=False,
        )
        assert result.status_code == 200
        assert "text/html" in result.headers["content-type"]
        assert current["number"] in result.text
        assert "Оплачен" in result.text
        assert "Вернуться на страницу результата" not in result.text
        assert "Вернитесь во вкладку браузера с приложением или закройте эту вкладку оплаты" in result.text
