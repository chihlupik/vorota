"""Application-level exceptions that are rendered as the contract error envelope."""

from __future__ import annotations

from typing import Any


class APIError(Exception):
    """Raised by routes/services to produce ``{"error": ...}`` responses."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: list[dict[str, Any]] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers
