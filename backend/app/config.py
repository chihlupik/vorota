"""Application settings loaded from environment variables."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration.

    Every variable listed in the specification's `.env.example` is represented
    here. Values are read case-insensitively from the environment or `.env`.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    database_url: str = "postgresql+psycopg://vorota:vorota@localhost:5432/vorota"

    jwt_secret: str = "dev-only-secret-change-me-use-at-least-32-bytes"
    access_ttl: int = 900
    refresh_ttl: int = 2_592_000

    frontend_url: str = "http://localhost:3000"
    event_timezone: str = "Europe/Kaliningrad"

    payment_provider: Literal["mock", "yookassa"] = "mock"
    yookassa_shop_id: str = ""
    yookassa_secret_key: str = ""

    smtp_host: str = "mailhog"
    smtp_port: int = 1025
    smtp_from: str = "info@vorotagallery.ru"

    telegram_bot_token: str = ""
    telegram_bot_username: str = ""

    media_dir: str = "./uploads"

    @property
    def cors_origins(self) -> list[str]:
        """Allowed browser origins, always including the local frontend."""

        origins = ["http://localhost:3000", self.frontend_url]
        return list(dict.fromkeys(origins))


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
