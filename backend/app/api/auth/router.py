"""Authentication endpoints (implemented in later phases)."""

from fastapi import APIRouter

router = APIRouter(prefix="/auth", tags=["auth"])
