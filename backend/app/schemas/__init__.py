"""Pydantic schemas for request/response payloads."""

from app.schemas.auth import (
    AuthResponse,
    LoginIn,
    PasswordChangeIn,
    PasswordForgotIn,
    PasswordResetIn,
    ProfileUpdate,
    RefreshIn,
    RegisterIn,
    StatusOut,
    TelegramLinkOut,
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
    "PasswordChangeIn",
    "PasswordForgotIn",
    "PasswordResetIn",
    "ProfileUpdate",
    "PublicTicketOut",
    "RefreshIn",
    "RegisterIn",
    "StatusOut",
    "TelegramLinkOut",
    "TicketOut",
    "TicketTypeOut",
    "TicketTypeSummary",
    "TokenPair",
    "UserOut",
    "error_payload",
]
