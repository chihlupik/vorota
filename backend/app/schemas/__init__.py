"""Pydantic schemas for request/response payloads."""

from app.schemas.auth import (
    AuthResponse,
    LoginIn,
    ProfileUpdate,
    RefreshIn,
    RegisterIn,
    TokenPair,
    UserOut,
)
from app.schemas.common import (
    ErrorBody,
    ErrorDetail,
    ErrorResponse,
    Page,
    PaginationMeta,
    error_payload,
)
from app.schemas.event import (
    EventCard,
    EventDetail,
    EventSummary,
    ExternalLinkOut,
    TicketTypeOut,
)
from app.schemas.order import (
    BuyerIn,
    OrderCreate,
    OrderCreatedOut,
    OrderItemIn,
    OrderItemOut,
    OrderOut,
)
from app.schemas.page import PageOut
from app.schemas.ticket import PublicTicketOut, TicketOut, TicketTypeSummary

__all__ = [
    "AuthResponse",
    "BuyerIn",
    "ErrorBody",
    "ErrorDetail",
    "ErrorResponse",
    "EventCard",
    "EventDetail",
    "EventSummary",
    "ExternalLinkOut",
    "LoginIn",
    "OrderCreate",
    "OrderCreatedOut",
    "OrderItemIn",
    "OrderItemOut",
    "OrderOut",
    "Page",
    "PageOut",
    "PaginationMeta",
    "ProfileUpdate",
    "PublicTicketOut",
    "RefreshIn",
    "RegisterIn",
    "TicketOut",
    "TicketTypeOut",
    "TicketTypeSummary",
    "TokenPair",
    "UserOut",
    "error_payload",
]
