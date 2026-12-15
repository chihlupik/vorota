"""Password hashing and JWT token helpers."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import jwt
from passlib.context import CryptContext

from app.config import settings
from app.models import User

ALGORITHM = "HS256"

password_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


class TokenError(Exception):
    """Raised when a token cannot be trusted."""


def hash_password(password: str) -> str:
    return password_context.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return password_context.verify(password, password_hash)
    except (ValueError, TypeError):
        return False


def _create_token(user: User, token_type: str, ttl_seconds: int) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user.id),
        "type": token_type,
        "role": user.role.value,
        "iat": now,
        "exp": now + timedelta(seconds=ttl_seconds),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def create_access_token(user: User) -> str:
    return _create_token(user, "access", settings.access_ttl)


def create_refresh_token(user: User) -> str:
    return _create_token(user, "refresh", settings.refresh_ttl)


def create_token_pair(user: User) -> tuple[str, str]:
    return create_access_token(user), create_refresh_token(user)


def create_password_reset_token(user: User) -> str:
    return _create_token(user, "password_reset", 3600)


def create_telegram_link_token(user: User) -> str:
    return _create_token(user, "telegram_link", 900)


def decode_token(token: str, *, expected_type: str) -> int:
    """Validate a JWT and return the subject user id."""

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("token expired") from exc
    except jwt.PyJWTError as exc:
        raise TokenError("invalid token") from exc

    if payload.get("type") != expected_type:
        raise TokenError("wrong token type")

    subject = payload.get("sub")
    try:
        return int(subject)
    except (TypeError, ValueError) as exc:
        raise TokenError("invalid subject") from exc
