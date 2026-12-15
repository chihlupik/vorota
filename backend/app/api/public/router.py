"""Public catalogue, order and ticket routers."""

from fastapi import APIRouter

from app.api.public import catalog, orders, tickets

router = APIRouter()
router.include_router(catalog.router)
router.include_router(orders.router)
router.include_router(tickets.router)

__all__ = ["router"]
