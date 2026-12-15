"""CMS page schema."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.enums import PageStatus


class PageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    slug: str
    title: str
    content_html: str
    status: PageStatus
    seo_title: str | None = None
    seo_description: str | None = None
    updated_at: datetime
