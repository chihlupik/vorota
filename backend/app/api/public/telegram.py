"""Telegram bot webhook used to link a chat to a user account."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session

from app.api.deps import DbSession
from app.models import User
from app.services.notifications import send_telegram_message
from app.services.security import TokenError, decode_token

router = APIRouter(tags=["telegram"])


def _extract_message(payload: dict[str, Any]) -> tuple[str | None, str] | None:
    message = payload.get("message") or payload.get("edited_message")
    if not isinstance(message, dict):
        return None
    chat = message.get("chat") or {}
    chat_id = chat.get("id") if isinstance(chat, dict) else None
    text = message.get("text")
    if chat_id is None or not isinstance(text, str):
        return None
    return str(chat_id), text.strip()


def _link_user(db: Session, chat_id: str, text: str) -> User | None:
    if not text.startswith("/start"):
        return None
    parts = text.split(maxsplit=1)
    token = parts[1].strip() if len(parts) > 1 else ""
    if not token:
        return None
    try:
        user_id = decode_token(token, expected_type="telegram_link")
    except TokenError:
        return None
    user = db.get(User, user_id)
    if user is None:
        return None
    user.telegram_chat_id = chat_id[:64]
    db.commit()
    return user


@router.post("/telegram/webhook")
async def telegram_webhook(request: Request, db: DbSession) -> dict[str, bool]:
    try:
        payload = await request.json()
    except (ValueError, UnicodeDecodeError):
        return {"ok": True}
    if not isinstance(payload, dict):
        return {"ok": True}

    extracted = _extract_message(payload)
    if extracted is None:
        return {"ok": True}

    chat_id, text = extracted
    user = _link_user(db, chat_id, text)
    if user is not None:
        send_telegram_message(
            db,
            chat_id=chat_id,
            text=(
                f"Готово! Telegram привязан к аккаунту {user.email}. "
                "Уведомления о билетах и событиях будут приходить сюда, "
                "если включена опция «Уведомления в Telegram»."
            ),
            template="telegram_link",
        )
        db.commit()
    return {"ok": True}
