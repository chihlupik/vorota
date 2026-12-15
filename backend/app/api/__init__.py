"""Aggregate all versioned API routers."""

from fastapi import APIRouter

from app.api import admin, auth, payments, public

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(auth.me_router)
api_router.include_router(public.router)
api_router.include_router(admin.router)
api_router.include_router(payments.router)

__all__ = ["api_router"]
