"""User registration and authentication helpers."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import APIError
from app.models import User
from app.models.enums import UserRole
from app.schemas.auth import RegisterIn
from app.services.security import hash_password, verify_password


def normalize_email(email: str) -> str:
    return email.strip().lower()


def get_user_by_email(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == normalize_email(email)))


def register_user(db: Session, payload: RegisterIn) -> User:
    email = normalize_email(str(payload.email))
    if get_user_by_email(db, email) is not None:
        raise APIError(409, "email_taken", "Пользователь с таким email уже зарегистрирован")

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        name=payload.name.strip(),
        role=UserRole.visitor,
        notify_email=True,
        notify_telegram=False,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise APIError(409, "email_taken", "Пользователь с таким email уже зарегистрирован") from exc
    db.refresh(user)
    return user


def authenticate_user(db: Session, email: str, password: str) -> User:
    user = get_user_by_email(db, email)
    if user is None or not verify_password(password, user.password_hash):
        raise APIError(401, "invalid_credentials", "Неверный email или пароль")
    return user
