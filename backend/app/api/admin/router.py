"""Admin CMS endpoints (implemented in later phases)."""

from fastapi import APIRouter

router = APIRouter(prefix="/admin", tags=["admin"])
