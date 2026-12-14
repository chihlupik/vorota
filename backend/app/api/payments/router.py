"""Payment provider endpoints and webhooks (implemented in later phases)."""

from fastapi import APIRouter

router = APIRouter(prefix="/payments", tags=["payments"])
