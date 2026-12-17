"""Mock payment page and YooKassa webhook."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlencode, urlparse

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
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


_STATUS_LABELS = {
    "pending": "Ожидает оплаты",
    "paid": "Оплачен",
    "canceled": "Отменён",
    "expired": "Истёк",
    "refunded": "Возвращён",
}


def _http_origin(value: str | None) -> str | None:
    """Return ``scheme://host[:port]`` for a valid http(s) URL, else ``None``."""

    if not value:
        return None
    try:
        parsed = urlparse(value.strip())
    except ValueError:
        return None
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{scheme}://{parsed.netloc}"


def _return_origin_from_referer(referer: str | None) -> str:
    """Extract the frontend origin from the Referer header.

    ``file://`` is preserved as a sentinel so the result page can explain why
    an automatic redirect is impossible. Missing/invalid referers yield an
    empty string.
    """

    if not referer:
        return ""
    value = referer.strip()
    if value.lower().startswith("file://"):
        return "file://"
    return _http_origin(value) or ""


def _result_url(order: Order, origin: str) -> str:
    query = urlencode({"order_id": order.id, "token": order.guest_token})
    return f"{origin.rstrip('/')}/checkout/result?{query}"


def _result_redirect(order: Order, origin: str) -> RedirectResponse:
    return RedirectResponse(url=_result_url(order, origin), status_code=302)


@router.get("/mock/{payment_id}", response_class=HTMLResponse)
def mock_payment_page(payment_id: str, request: Request, db: DbSession) -> HTMLResponse:
    _ensure_mock_provider()
    order = _mock_order(db, payment_id)
    return_origin = _return_origin_from_referer(request.headers.get("referer"))
    html = render_template("mock_payment.html", order=order, return_origin=return_origin)
    return HTMLResponse(content=html)


@router.post("/mock/{payment_id}")
def process_mock_payment(
    payment_id: str,
    db: DbSession,
    action: str = Form(...),
    return_origin: str = Form(""),
) -> Response:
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

    origin = _http_origin(return_origin)
    if origin is not None:
        return _result_redirect(processed, origin)

    result_url = _result_url(processed, settings.frontend_url)
    html = render_template(
        "mock_payment_result.html",
        order=processed,
        status_label=_STATUS_LABELS.get(processed.status.value, processed.status.value),
        result_url=result_url,
        from_file=return_origin.strip().lower().startswith("file://"),
    )
    return HTMLResponse(content=html)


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
