"""slowapi limiter shared by the FastAPI app and route decorators."""

from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address

# In-process memory storage is appropriate for the single-container MVP.
limiter = Limiter(key_func=get_remote_address)
