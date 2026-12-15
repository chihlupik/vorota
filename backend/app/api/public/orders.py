"""Order creation, access and cancellation endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request

from app.api.deps import CurrentUser, DbSession, OptionalUser, Pagination
from app.rate_limit import limiter
from app.schemas.common import Page
from app.schemas.order import OrderCreate, OrderCreatedOut, OrderOut
from app.services.orders import (
    cancel_order,
    create_order,
    get_order_for_access,
    get_user_orders,
)

router = APIRouter(tags=["orders"])


@router.post("/orders", response_model=OrderCreatedOut, status_code=201)
@limiter.limit("20/minute")
def create_order_endpoint(
    request: Request,
    payload: OrderCreate,
    db: DbSession,
    user: OptionalUser,
) -> OrderCreatedOut:
    order = create_order(db, payload, user, str(request.base_url))
    return OrderCreatedOut.model_validate(order)


@router.get("/orders/{order_id}", response_model=OrderOut)
@limiter.limit("120/minute")
def read_order(
    request: Request,
    order_id: int,
    db: DbSession,
    user: OptionalUser,
    token: str | None = Query(default=None, description="Гостевой токен заказа"),
) -> OrderOut:
    order = get_order_for_access(db, order_id, user, token)
    return OrderOut.model_validate(order)


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
@limiter.limit("30/minute")
def cancel_order_endpoint(
    request: Request,
    order_id: int,
    db: DbSession,
    user: OptionalUser,
    token: str | None = Query(default=None, description="Гостевой токен заказа"),
) -> OrderOut:
    order = cancel_order(db, order_id, user, token)
    return OrderOut.model_validate(order)


@router.get("/me/orders", response_model=Page[OrderOut])
def my_orders(db: DbSession, user: CurrentUser, pages: Pagination) -> Page[OrderOut]:
    page, page_size = pages
    orders, total = get_user_orders(db, user, page, page_size)
    return Page[OrderOut](
        items=[OrderOut.model_validate(order) for order in orders],
        total=total,
        page=page,
        page_size=page_size,
    )
