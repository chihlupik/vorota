"""Authentication, token refresh and profile endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.deps import CurrentUser, DbSession
from app.errors import APIError
from app.models import User
from app.rate_limit import limiter
from app.schemas.auth import (
    AuthResponse,
    LoginIn,
    ProfileUpdate,
    RefreshIn,
    RegisterIn,
    TokenPair,
    UserOut,
)
from app.services.security import TokenError, create_token_pair, decode_token
from app.services.users import authenticate_user, register_user

router = APIRouter(prefix="/auth", tags=["auth"])
me_router = APIRouter(tags=["auth"])


def _auth_response(user: User) -> AuthResponse:
    access_token, refresh_token = create_token_pair(user)
    return AuthResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=UserOut.model_validate(user),
    )


@router.post("/register", response_model=AuthResponse, status_code=201)
@limiter.limit("10/minute")
def register(request: Request, payload: RegisterIn, db: DbSession) -> AuthResponse:
    user = register_user(db, payload)
    return _auth_response(user)


@router.post("/login", response_model=AuthResponse)
@limiter.limit("10/minute")
def login(request: Request, payload: LoginIn, db: DbSession) -> AuthResponse:
    user = authenticate_user(db, str(payload.email), payload.password)
    return _auth_response(user)


@router.post("/refresh", response_model=TokenPair)
@limiter.limit("30/minute")
def refresh(request: Request, payload: RefreshIn, db: DbSession) -> TokenPair:
    try:
        user_id = decode_token(payload.refresh_token, expected_type="refresh")
    except TokenError as exc:
        raise APIError(401, "invalid_token", "Недействительный refresh-токен") from exc

    user = db.get(User, user_id)
    if user is None:
        raise APIError(401, "invalid_token", "Пользователь не найден")

    access_token, refresh_token = create_token_pair(user)
    return TokenPair(access_token=access_token, refresh_token=refresh_token)


@me_router.get("/me", response_model=UserOut)
def read_me(user: CurrentUser) -> User:
    return user


@me_router.patch("/me", response_model=UserOut)
def update_me(payload: ProfileUpdate, user: CurrentUser, db: DbSession) -> User:
    if payload.name is not None:
        user.name = payload.name
    if "phone" in payload.model_fields_set:
        user.phone = payload.phone
    if payload.notify_email is not None:
        user.notify_email = payload.notify_email
    if payload.notify_telegram is not None:
        user.notify_telegram = payload.notify_telegram

    db.commit()
    db.refresh(user)
    return user
