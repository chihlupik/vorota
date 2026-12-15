"""In-process APScheduler jobs: order expiry and 24-hour reminders."""

from __future__ import annotations

import logging
from datetime import timedelta

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from app.config import settings
from app.db import SessionLocal
from app.models import Event, Order, Ticket, TicketType
from app.models.enums import OrderStatus
from app.services.notifications import send_order_reminder
from app.services.time import utcnow

logger = logging.getLogger(__name__)

_scheduler: BackgroundScheduler | None = None


def _order_quantities(order: Order) -> list[tuple[int, int]]:
    quantities: list[tuple[int, int]] = []
    for item in order.items or []:
        try:
            quantities.append((int(item["ticket_type_id"]), int(item["quantity"])))
        except (KeyError, TypeError, ValueError):
            continue
    return quantities


def expire_pending_orders() -> None:
    """Mark pending orders older than 15 minutes as expired and free seats."""

    now = utcnow()
    cutoff = now - timedelta(minutes=15)
    with SessionLocal() as db:
        try:
            orders = db.scalars(
                select(Order)
                .where(
                    Order.status == OrderStatus.pending,
                    or_(
                        Order.expires_at <= now,
                        Order.created_at <= cutoff,
                    ),
                )
                .order_by(Order.id)
                .with_for_update(skip_locked=True)
            ).all()

            for order in orders:
                quantities = _order_quantities(order)
                ids = sorted({ticket_type_id for ticket_type_id, _ in quantities})
                locked = (
                    db.scalars(
                        select(TicketType)
                        .where(TicketType.id.in_(ids))
                        .order_by(TicketType.id)
                        .with_for_update()
                    ).all()
                    if ids
                    else []
                )
                by_id = {ticket_type.id: ticket_type for ticket_type in locked}
                for ticket_type_id, quantity in quantities:
                    ticket_type = by_id.get(ticket_type_id)
                    if ticket_type is not None:
                        ticket_type.quantity_reserved = max(
                            ticket_type.quantity_reserved - quantity, 0
                        )
                order.status = OrderStatus.expired
                order.expires_at = None

            if orders:
                db.commit()
                logger.info("Expired %s pending orders", len(orders))
        except Exception:
            db.rollback()
            logger.exception("Failed to expire pending orders")


def send_event_reminders() -> None:
    """Send one reminder for paid orders of events starting in 23–25 hours."""

    now = utcnow()
    start = now + timedelta(hours=23)
    end = now + timedelta(hours=25)
    with SessionLocal() as db:
        try:
            orders = db.scalars(
                select(Order)
                .join(Event, Order.event_id == Event.id)
                .options(
                    selectinload(Order.event),
                    selectinload(Order.tickets).selectinload(Ticket.ticket_type),
                )
                .where(
                    Order.status == OrderStatus.paid,
                    Order.reminder_sent_at.is_(None),
                    Event.date_start >= start,
                    Event.date_start <= end,
                )
                .order_by(Order.id)
            ).all()

            for order in orders:
                send_order_reminder(db, order)
                order.reminder_sent_at = utcnow()
                db.commit()

            if orders:
                logger.info("Sent %s event reminders", len(orders))
        except Exception:
            db.rollback()
            logger.exception("Failed to send event reminders")


def start_scheduler() -> BackgroundScheduler:
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        return _scheduler

    scheduler = BackgroundScheduler(timezone=settings.event_timezone)
    scheduler.add_job(
        expire_pending_orders,
        trigger=IntervalTrigger(minutes=1),
        id="expire_pending_orders",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.add_job(
        send_event_reminders,
        trigger=IntervalTrigger(hours=1),
        id="send_event_reminders",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.start()
    _scheduler = scheduler
    logger.info("APScheduler started")
    return scheduler


def shutdown_scheduler() -> None:
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        _scheduler.shutdown(wait=False)
    _scheduler = None


__all__ = [
    "expire_pending_orders",
    "send_event_reminders",
    "shutdown_scheduler",
    "start_scheduler",
]
