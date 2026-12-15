"""Mock payment page and YooKassa webhook."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlencode

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import DbSession
from app.config import settings
from app.errors import APIError
from app.models import Order
from app.models.enums import PaymentProvider
from app.services.notifications import render_template
from app.services.payments import (
    process_payment_result,
    verify_yookassa_payment,
)

router = APIRouter(prefix="/payments", tags=["payments"])


def _ensure_mock_provider() -> None:
    if settings.payment_provider != PaymentProvider.mock.value:
        raise APIError(404, "not_found", "Тестовая оплата недоступна")


def _mock_order(db: DbSession, payment_id: str) -> Order:
    order = db.scalar(
        select(Order)
        .options(selectinload(Order.event))
        .where(Order.payment_id == payment_id)
    )
    if order is None:
        raise APIError(404, "not_found", "Платёж не найден")
    return order


def _result_redirect(order: Order) -> RedirectResponse:
    query = urlencode({"order_id": order.id, "token": order.guest_token})
    url = f"{settings.frontend_url.rstrip('/')}/checkout/result?{query}"
    return RedirectResponse(url=url, status_code=302)


@router.get("/mock/{payment_id}", response_class=HTMLResponse)
def mock_payment_page(payment_id: str, db: DbSession) -> HTMLResponse:
    _ensure_mock_provider()
    order = _mock_order(db, payment_id)
    html = render_template("mock_payment.html", order=order)
    return HTMLResponse(content=html)


@router.post("/mock/{payment_id}")
def process_mock_payment(
    payment_id: str,
    db: DbSession,
    action: str = Form(...),
) -> RedirectResponse:
    _ensure_mock_provider()
    if action not in {"pay", "reject"}:
        raise APIError(400, "bad_request", "Неизвестное действие оплаты")

    order = _mock_order(db, payment_id)
    processed = process_payment_result(
        db,
        payment_id=payment_id,
        provider=PaymentProvider.mock,
        success=action == "pay",
        amount_kopecks=order.total_kopecks,
        order_id=order.id,
        raise_missing=True,
    )
    if processed is None:  # pragma: no cover - raise_missing makes this unreachable
        raise APIError(404, "not_found", "Платёж не найден")
    return _result_redirect(processed)


@router.post("/webhook/yookassa")
async def yookassa_webhook(request: Request, db: DbSession) -> dict[str, Any]:
    try:
        payload = await request.json()
    except Exception as exc:
        raise APIError(400, "bad_request", "Некорректный JSON вебхука") from exc

    obj = payload.get("object") if isinstance(payload, dict) else None
    payment_id = obj.get("id") if isinstance(obj, dict) else None
    if not payment_id:
        raise APIError(400, "bad_request", "В вебхуке отсутствует id платежа")

    # The payload's status/amount are intentionally ignored: only YooKassa's API
    # response is authoritative.
    verified = verify_yookassa_payment(str(payment_id))

    if verified.status not in {"succeeded", "canceled"}:
        return {"status": "ok", "processed": False}

    order = process_payment_result(
        db,
        payment_id=verified.payment_id,
        provider=PaymentProvider.yookassa,
        success=verified.status == "succeeded",
        amount_kopecks=verified.amount_kopecks,
        order_id=verified.order_id,
    )
    return {"status": "ok", "processed": order is not None}
