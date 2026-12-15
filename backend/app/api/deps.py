"""FastAPI dependencies: database, pagination and JWT authentication."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db import get_db
from app.errors import APIError
from app.models import User
from app.models.enums import UserRole
from app.services.security import TokenError, decode_token

bearer_scheme = HTTPBearer(auto_error=False, description="JWT access token")

Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)]
DbSession = Annotated[Session, Depends(get_db)]


def pagination(
    page: Annotated[int, Query(ge=1, description="Номер страницы, начиная с 1")] = 1,
    page_size: Annotated[int, Query(ge=1, le=100, description="Размер страницы")] = 20,
) -> tuple[int, int]:
    return page, page_size


Pagination = Annotated[tuple[int, int], Depends(pagination)]


def _resolve_user(credentials: HTTPAuthorizationCredentials | None, db: Session) -> User:
    if credentials is None:
        raise APIError(
            401,
            "unauthorized",
            "Требуется авторизация",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        user_id = decode_token(credentials.credentials, expected_type="access")
    except TokenError as exc:
        raise APIError(
            401,
            "unauthorized",
            "Недействительный или истёкший токен",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user = db.get(User, user_id)
    if user is None:
        raise APIError(401, "unauthorized", "Пользователь не найден")
    return user


def get_current_user(credentials: Credentials, db: DbSession) -> User:
    return _resolve_user(credentials, db)


def get_optional_user(credentials: Credentials, db: DbSession) -> User | None:
    """Return the authenticated user when a token is supplied, otherwise ``None``."""

    if credentials is None:
        return None
    return _resolve_user(credentials, db)


def require_admin(user: Annotated[User, Depends(get_current_user)]) -> User:
    if user.role != UserRole.admin:
        raise APIError(403, "forbidden", "Недостаточно прав")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
OptionalUser = Annotated[User | None, Depends(get_optional_user)]
AdminUser = Annotated[User, Depends(require_admin)]
