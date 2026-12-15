"""Shared Pydantic field types."""

from __future__ import annotations

from typing import Annotated

from email_validator import EmailNotValidError, validate_email
from pydantic import AfterValidator


def _validate_email(value: str) -> str:
    """Validate an email address while allowing the project's `.local` seed domain.

    ``email-validator`` treats RFC 6762 ``.local`` names as special-use and
    rejects them globally. The specification seeds accounts such as
    ``admin@vorota.local``, so that domain gets a lighter syntax check while all
    other addresses use the full validator (without DNS deliverability checks).
    """

    value = value.strip()
    if not value or value.count("@") != 1:
        raise ValueError("Некорректный email")

    local_part, domain = value.rsplit("@", 1)
    if domain.lower().endswith(".local"):
        if (
            not local_part
            or not domain
            or domain.startswith(".")
            or domain.endswith(".")
            or any(char.isspace() for char in value)
        ):
            raise ValueError("Некорректный email")
        return value.lower()

    try:
        validated = validate_email(value, check_deliverability=False)
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from exc
    return validated.normalized


EmailAddress = Annotated[str, AfterValidator(_validate_email)]
