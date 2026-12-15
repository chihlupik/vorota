"""Email/Telegram notifications with a fail-safe delivery log.

The demo must work without SMTP credentials or a Telegram bot token. Any
delivery attempt therefore records a :class:`NotificationLog` row with status
``sent``, ``failed`` or ``logged`` and never propagates transport errors to the
caller.
"""

from __future__ import annotations

import html
import logging
import smtplib
from datetime import UTC, datetime
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.models import NotificationLog, Order, Ticket, User
from app.models.enums import NotificationChannel, NotificationStatus
from app.services.tickets import generate_qr_png
from app.services.time import as_utc, utcnow

logger = logging.getLogger(__name__)

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates"
env = Environment(
    loader=FileSystemLoader(str(TEMPLATE_DIR)),
    autoescape=select_autoescape(["html", "xml"]),
)


def _format_datetime(value: datetime | None) -> str:
    if value is None:
        return ""
    value = as_utc(value) or value
    try:
        local = value.astimezone(ZoneInfo(settings.event_timezone))
    except (KeyError, ValueError):
        local = value.astimezone(UTC)
    return local.strftime("%d.%m.%Y %H:%M")


def _format_money(kopecks: int | None) -> str:
    value = int(kopecks or 0)
    rubles, cents = divmod(value, 100)
    if cents:
        return f"{rubles} ₽ {cents:02d} коп."
    return f"{rubles} ₽"


env.filters["dt"] = _format_datetime
env.filters["money"] = _format_money


def render_template(template: str, **context: Any) -> str:
    return env.get_template(template).render(**context)


def _safe_rollback(db: Session) -> None:
    try:
        db.rollback()
    except Exception:  # rollback itself is best-effort
        logger.exception("Database rollback failed")


def _record(
    db: Session,
    *,
    channel: NotificationChannel,
    recipient: str,
    template: str,
    status: NotificationStatus,
    order_id: int | None,
    error: str | None = None,
) -> None:
    db.add(
        NotificationLog(
            channel=channel,
            recipient=recipient[:320],
            template=template[:64],
            order_id=order_id,
            status=status,
            error=error[:2000] if error else None,
        )
    )


def send_email(
    db: Session,
    *,
    to: str,
    subject: str,
    template: str,
    context: dict[str, Any],
    order_id: int | None = None,
    attachments: list[tuple[str, str, bytes]] | None = None,
) -> None:
    """Render and send an HTML email; records the result in ``NotificationLog``."""

    try:
        html_body = render_template(f"{template}.html", **context)
    except Exception as exc:  # delivery must never break business flow
        logger.exception("Failed to render email template %s", template)
        _record(
            db,
            channel=NotificationChannel.email,
            recipient=to,
            template=template,
            status=NotificationStatus.failed,
            order_id=order_id,
            error=f"template: {exc}",
        )
        return

    if not settings.smtp_host.strip():
        _record(
            db,
            channel=NotificationChannel.email,
            recipient=to,
            template=template,
            status=NotificationStatus.logged,
            order_id=order_id,
            error="SMTP не настроен",
        )
        return

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr(("Ворота", settings.smtp_from))
    message["To"] = to
    message.set_content("Для просмотра письма откройте HTML-версию.")
    message.add_alternative(html_body, subtype="html")

    for filename, cid, payload in attachments or []:
        # Attach inline images to the HTML alternative itself, so the message
        # becomes multipart/related nested inside multipart/alternative.
        html_part = message.get_payload()[1]
        html_part.add_related(
            payload,
            maintype="image",
            subtype="png",
            cid=f"<{cid}>",
            filename=filename,
        )

    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=8) as smtp:
            smtp.send_message(message)
    except Exception as exc:  # noqa: BLE001 - network failures are logged, not raised
        logger.warning("SMTP delivery to %s failed: %s", to, exc)
        _record(
            db,
            channel=NotificationChannel.email,
            recipient=to,
            template=template,
            status=NotificationStatus.failed,
            order_id=order_id,
            error=str(exc),
        )
        return

    _record(
        db,
        channel=NotificationChannel.email,
        recipient=to,
        template=template,
        status=NotificationStatus.sent,
        order_id=order_id,
    )


def send_telegram_message(
    db: Session,
    *,
    chat_id: str | None,
    text: str,
    template: str,
    order_id: int | None = None,
) -> None:
    """Send a Telegram message if configured, otherwise only log the attempt."""

    if not chat_id:
        return

    if not settings.telegram_bot_token.strip():
        _record(
            db,
            channel=NotificationChannel.telegram,
            recipient=chat_id,
            template=template,
            status=NotificationStatus.logged,
            order_id=order_id,
            error="Telegram-бот не настроен",
        )
        return

    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    try:
        response = httpx.post(
            url,
            json={
                "chat_id": chat_id,
                "text": text[:4096],
                "disable_web_page_preview": True,
            },
            timeout=8,
        )
        if response.status_code >= 400:
            raise RuntimeError(f"Telegram API {response.status_code}: {response.text[:300]}")
    except Exception as exc:  # noqa: BLE001 - network failures are logged, not raised
        logger.warning("Telegram delivery to %s failed: %s", chat_id, exc)
        _record(
            db,
            channel=NotificationChannel.telegram,
            recipient=chat_id,
            template=template,
            status=NotificationStatus.failed,
            order_id=order_id,
            error=str(exc),
        )
        return

    _record(
        db,
        channel=NotificationChannel.telegram,
        recipient=chat_id,
        template=template,
        status=NotificationStatus.sent,
        order_id=order_id,
    )


def _load_order(db: Session, order_id: int) -> Order | None:
    return db.scalar(
        select(Order)
        .options(
            selectinload(Order.event),
            selectinload(Order.tickets).selectinload(Ticket.ticket_type),
            selectinload(Order.tickets).selectinload(Ticket.event),
        )
        .where(Order.id == order_id)
    )


def _telegram_recipient(db: Session, order: Order) -> tuple[str | None, User | None]:
    if order.user_id is None:
        return None, None
    user = db.get(User, order.user_id)
    if user is None or not user.notify_telegram or not user.telegram_chat_id:
        return None, user
    return user.telegram_chat_id, user


def _ticket_links(order: Order) -> list[str]:
    base = settings.frontend_url.rstrip("/")
    return [f"{base}/t/{ticket.code}" for ticket in order.tickets]


def _order_header(order: Order) -> str:
    event = order.event
    return (
        f"Заказ {order.number}\n"
        f"{event.title}\n"
        f"{_format_datetime(event.date_start)}\n"
        f"{event.venue}, {event.address}\n"
    )


def send_order_paid_notifications(db: Session, order: Order) -> None:
    """Send the paid-order email (with QR attachments) and Telegram message."""

    try:
        fresh = _load_order(db, order.id) or order
        event = fresh.event
        tickets = list(fresh.tickets)
        base = settings.frontend_url.rstrip("/")

        attachments: list[tuple[str, str, bytes]] = []
        for ticket in tickets:
            try:
                attachments.append(
                    (
                        f"ticket-{ticket.id}.png",
                        f"qr_{ticket.id}",
                        generate_qr_png(ticket.code),
                    )
                )
            except Exception:
                logger.exception("QR generation failed for ticket %s", ticket.id)

        context = {
            "order": fresh,
            "event": event,
            "tickets": tickets,
            "frontend_url": base,
            "total": fresh.total_kopecks,
        }
        send_email(
            db,
            to=fresh.buyer_email,
            subject=f"Билеты по заказу {fresh.number} — «Ворота»",
            template="order_paid",
            context=context,
            order_id=fresh.id,
            attachments=attachments,
        )

        chat_id, _ = _telegram_recipient(db, fresh)
        lines = ["✅ Оплата получена", _order_header(fresh), "Билеты:"]
        lines.extend(f"• {link}" for link in _ticket_links(fresh))
        send_telegram_message(
            db,
            chat_id=chat_id,
            text="\n".join(lines),
            template="order_paid",
            order_id=fresh.id,
        )
        db.commit()
    except Exception:
        logger.exception("order_paid notification pipeline failed for order %s", order.id)
        _safe_rollback(db)


def send_order_reminder(db: Session, order: Order) -> None:
    """Send the 24-hour reminder for a paid order."""

    try:
        fresh = _load_order(db, order.id) or order
        event = fresh.event
        base = settings.frontend_url.rstrip("/")
        context = {
            "order": fresh,
            "event": event,
            "tickets": list(fresh.tickets),
            "frontend_url": base,
        }
        send_email(
            db,
            to=fresh.buyer_email,
            subject=f"Напоминание: {event.title} уже завтра — «Ворота»",
            template="reminder_24h",
            context=context,
            order_id=fresh.id,
        )

        chat_id, _ = _telegram_recipient(db, fresh)
        lines = ["⏰ Напоминание о событии", _order_header(fresh), "Ваши билеты:"]
        lines.extend(f"• {link}" for link in _ticket_links(fresh))
        send_telegram_message(
            db,
            chat_id=chat_id,
            text="\n".join(lines),
            template="reminder_24h",
            order_id=fresh.id,
        )
        db.commit()
    except Exception:
        logger.exception("reminder_24h pipeline failed for order %s", order.id)
        _safe_rollback(db)


def send_refund_notification(db: Session, order: Order) -> None:
    try:
        fresh = _load_order(db, order.id) or order
        event = fresh.event
        base = settings.frontend_url.rstrip("/")
        context = {
            "order": fresh,
            "event": event,
            "tickets": list(fresh.tickets),
            "frontend_url": base,
        }
        send_email(
            db,
            to=fresh.buyer_email,
            subject=f"Возврат по заказу {fresh.number} — «Ворота»",
            template="refund",
            context=context,
            order_id=fresh.id,
        )

        chat_id, _ = _telegram_recipient(db, fresh)
        text = (
            "💸 Возврат оформлен\n"
            f"Заказ {fresh.number}\n"
            f"{event.title}\n"
            f"Сумма возврата: {_format_money(fresh.total_kopecks)}"
        )
        send_telegram_message(
            db,
            chat_id=chat_id,
            text=text,
            template="refund",
            order_id=fresh.id,
        )
        db.commit()
    except Exception:
        logger.exception("refund notification pipeline failed for order %s", order.id)
        _safe_rollback(db)


def send_password_reset_email(db: Session, user: User, token: str) -> None:
    link = f"{settings.frontend_url.rstrip('/')}/reset-password?token={token}"
    try:
        send_email(
            db,
            to=user.email,
            subject="Сброс пароля — «Ворота»",
            template="password_reset",
            context={"user": user, "link": link},
        )
        db.commit()
    except Exception:
        logger.exception("password reset email failed for user %s", user.id)
        _safe_rollback(db)


def telegram_plain_text_event(event_title: str, value: datetime) -> str:
    """Tiny helper shared with the Telegram webhook for confirmation replies."""

    return f"{html.escape(event_title)} — {_format_datetime(value)}"


def now_utc() -> datetime:
    return utcnow()
