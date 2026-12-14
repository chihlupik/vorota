"""Enumerations shared by models, schemas and services."""

from __future__ import annotations

from enum import Enum


class UserRole(str, Enum):
    visitor = "visitor"
    admin = "admin"


class EventType(str, Enum):
    exhibition = "exhibition"
    lecture = "lecture"
    masterclass = "masterclass"
    concert = "concert"
    theatre = "theatre"
    tour = "tour"
    other = "other"


class EventStatus(str, Enum):
    draft = "draft"
    published = "published"
    archived = "archived"


class PageStatus(str, Enum):
    draft = "draft"
    published = "published"


class OrderStatus(str, Enum):
    pending = "pending"
    paid = "paid"
    canceled = "canceled"
    expired = "expired"
    refunded = "refunded"


class TicketStatus(str, Enum):
    issued = "issued"
    used = "used"
    canceled = "canceled"


class PaymentProvider(str, Enum):
    mock = "mock"
    yookassa = "yookassa"


class NotificationChannel(str, Enum):
    email = "email"
    telegram = "telegram"


class NotificationStatus(str, Enum):
    sent = "sent"
    failed = "failed"
    logged = "logged"
