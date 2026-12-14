"""Import every model so SQLAlchemy's registry is fully configured."""

from app.models.base import Base
from app.models.event import Event
from app.models.media import Media
from app.models.notification import NotificationLog
from app.models.order import Order
from app.models.page import Page
from app.models.ticket import Ticket
from app.models.ticket_type import TicketType
from app.models.user import User

__all__ = [
    "Base",
    "Event",
    "Media",
    "NotificationLog",
    "Order",
    "Page",
    "Ticket",
    "TicketType",
    "User",
]
