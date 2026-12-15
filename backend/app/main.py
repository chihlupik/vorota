"""FastAPI application entry point."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import api_router
from app.config import settings
from app.errors import APIError
from app.jobs.scheduler import shutdown_scheduler, start_scheduler
from app.rate_limit import limiter
from app.schemas.common import error_payload

ERROR_CODES: dict[int, str] = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    422: "validation_error",
    429: "too_many_requests",
    500: "internal_error",
}


def _error_response(
    status_code: int,
    code: str,
    message: str,
    details: list[dict[str, Any]] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=error_payload(code, message, details),
    )


def create_app() -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        start_scheduler()
        try:
            yield
        finally:
            shutdown_scheduler()

    app = FastAPI(
        title="Ворота — API",
        description="API арт-пространства «Ворота» (афиша, билеты, CMS).",
        version="0.3.0",
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/api/v1/openapi.json",
        lifespan=lifespan,
    )

    app.state.limiter = limiter

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(APIError)
    async def api_error_handler(request: Request, exc: APIError) -> JSONResponse:
        response = _error_response(
            exc.status_code,
            exc.code,
            exc.message,
            exc.details,
        )
        if exc.headers:
            response.headers.update(exc.headers)
        return response

    @app.exception_handler(RateLimitExceeded)
    async def rate_limit_handler(
        request: Request, exc: RateLimitExceeded
    ) -> JSONResponse:
        return _error_response(
            429,
            "too_many_requests",
            "Слишком много запросов. Попробуйте позже.",
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = ERROR_CODES.get(exc.status_code, "http_error")

        message = "Ошибка запроса"
        details: list[dict[str, Any]] | None = None

        if isinstance(exc.detail, str):
            message = exc.detail
        elif isinstance(exc.detail, dict):
            code = str(exc.detail.get("code", code))
            message = str(exc.detail.get("message", message))
            raw_details = exc.detail.get("details")
            if isinstance(raw_details, list):
                details = raw_details

        headers = getattr(exc, "headers", None)
        response = _error_response(exc.status_code, code, message, details)
        if headers:
            response.headers.update(headers)
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = []
        for error in exc.errors():
            location = [
                str(part)
                for part in error.get("loc", ())
                if part not in ("body", "query", "path", "header", "cookie")
            ]
            details.append(
                {
                    "field": ".".join(location) or "request",
                    "message": error.get("msg", "Некорректное значение"),
                }
            )
        return _error_response(
            422,
            "validation_error",
            "Ошибка валидации данных",
            details,
        )

    @app.get("/healthz", tags=["system"])
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    media_path = Path(settings.media_dir)
    media_path.mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=str(media_path)), name="media")

    app.include_router(api_router, prefix="/api/v1")

    return app


app = create_app()
