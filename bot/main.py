"""Standalone Telegram reminder bot for the «Ворота» art space.

Uses Telegram Bot API long polling (no public HTTPS webhook required) and
stores linked chats / credentials / sent reminders in a small JSON state file.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("vorota-bot")

load_dotenv(Path(__file__).with_name(".env"))

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
API_URL = os.getenv("API_URL", "http://localhost:8000/api/v1").strip().rstrip("/")
STATE_FILE = Path(os.getenv("STATE_FILE", "data/state.json"))
REMINDER_INTERVAL = 300  # 5 minutes
KALININGRAD = timezone(timedelta(hours=2))  # Europe/Kaliningrad, no DST

MONTHS_GEN = [
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
]


class TelegramError(RuntimeError):
    """Raised when the Telegram Bot API returns ok=false."""


class State:
    """Tiny JSON state store with atomic writes."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.lock = asyncio.Lock()
        self.data: dict[str, Any] = {"chats": {}, "reminders_sent": {}}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            loaded = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                chats = loaded.get("chats")
                reminders = loaded.get("reminders_sent")
                self.data = {
                    "chats": chats if isinstance(chats, dict) else {},
                    "reminders_sent": reminders if isinstance(reminders, dict) else {},
                }
        except Exception:  # noqa: BLE001
            log.exception("Не удалось прочитать %s — начинаем с пустого состояния", self.path)

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(
            json.dumps(self.data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp, self.path)

    async def update(self, callback):  # type: ignore[no-untyped-def]
        async with self.lock:
            result = callback(self.data)
            self.save()
            return result

    def get_chat(self, chat_id: str) -> dict[str, Any] | None:
        chat = self.data["chats"].get(str(chat_id))
        return chat if isinstance(chat, dict) else None

    def has_reminder(self, ticket_id: int | str, kind: str) -> bool:
        sent = self.data["reminders_sent"].get(str(ticket_id))
        return isinstance(sent, list) and kind in sent


def format_datetime(value: str | None) -> str:
    if not value:
        return "дата уточняется"
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        local = dt.astimezone(KALININGRAD)
        return f"{local.day} {MONTHS_GEN[local.month - 1]} {local.year}, {local:%H:%M}"
    except (ValueError, TypeError):
        return str(value)


def parse_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def error_message(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        if isinstance(body, dict):
            err = body.get("error")
            if isinstance(err, dict) and err.get("message"):
                return str(err["message"])
            if body.get("detail"):
                return str(body["detail"])
    except Exception:  # noqa: BLE001
        pass
    return f"HTTP {resp.status_code}"


class Bot:
    def __init__(self) -> None:
        self.state = State(STATE_FILE)
        self.refresh_lock = asyncio.Lock()
        self.tg = httpx.AsyncClient(
            base_url=f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}",
            timeout=httpx.Timeout(40.0, connect=10.0),
        )
        self.api = httpx.AsyncClient(
            base_url=API_URL,
            timeout=httpx.Timeout(20.0, connect=10.0),
        )

    async def close(self) -> None:
        await self.tg.aclose()
        await self.api.aclose()

    # ------------------------------------------------------------------ Telegram
    async def tg_call(
        self,
        method: str,
        data: dict[str, Any] | None = None,
        files: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> Any:
        kwargs: dict[str, Any] = {}
        if timeout is not None:
            kwargs["timeout"] = timeout
        try:
            resp = await self.tg.post(method, data=data, files=files, **kwargs)
        except httpx.HTTPError as exc:
            raise TelegramError(f"сетевая ошибка Telegram: {exc}") from exc
        try:
            body = resp.json()
        except ValueError as exc:
            raise TelegramError(f"Telegram вернул HTTP {resp.status_code}") from exc
        if not body.get("ok"):
            raise TelegramError(str(body.get("description") or "Telegram API error"))
        return body.get("result")

    async def send_message(self, chat_id: str | int, text: str) -> None:
        # Telegram limit is 4096 chars; keep a safe margin.
        for i in range(0, len(text), 4000):
            await self.tg_call(
                "sendMessage",
                data={"chat_id": str(chat_id), "text": text[i : i + 4000]},
            )

    async def send_photo(
        self, chat_id: str | int, png: bytes, caption: str, filename: str
    ) -> None:
        await self.tg_call(
            "sendPhoto",
            data={"chat_id": str(chat_id), "caption": caption[:1024]},
            files={"photo": (filename, png, "image/png")},
            timeout=60.0,
        )

    # --------------------------------------------------------------- API helpers
    async def refresh_tokens(self, chat_id: str) -> bool:
        async with self.refresh_lock:
            chat = self.state.get_chat(chat_id)
            if not chat:
                return False
            refresh_token = chat.get("refresh_token")
            if not refresh_token:
                return False
            try:
                resp = await self.api.post(
                    "/auth/refresh", json={"refresh_token": refresh_token}
                )
            except httpx.HTTPError:
                log.exception("Ошибка обновления токенов chat_id=%s", chat_id)
                return False
            if resp.status_code != 200:
                log.warning(
                    "Не удалось обновить токены chat_id=%s: %s",
                    chat_id,
                    error_message(resp),
                )
                await self.state.update(
                    lambda data: data["chats"].get(chat_id, {}).update(
                        {"access_token": None, "refresh_token": None}
                    )
                )
                return False
            try:
                tokens = resp.json()
            except ValueError:
                return False
            if not tokens.get("access_token"):
                return False

            def _apply(data: dict[str, Any]) -> None:
                entry = data["chats"].get(chat_id)
                if entry is not None:
                    entry["access_token"] = tokens.get("access_token")
                    entry["refresh_token"] = tokens.get("refresh_token") or refresh_token

            await self.state.update(_apply)
            return True

    async def authed_request(
        self, chat_id: str, method: str, path: str, **kwargs: Any
    ) -> httpx.Response | None:
        chat = self.state.get_chat(chat_id)
        if not chat or not chat.get("access_token"):
            return None
        headers = {"Authorization": f"Bearer {chat['access_token']}"}
        try:
            resp = await self.api.request(method, path, headers=headers, **kwargs)
        except httpx.HTTPError as exc:
            log.warning("API-запрос %s %s не удался: %s", method, path, exc)
            return None
        if resp.status_code != 401:
            return resp
        if not await self.refresh_tokens(chat_id):
            return resp
        fresh = self.state.get_chat(chat_id)
        if not fresh or not fresh.get("access_token"):
            return resp
        headers = {"Authorization": f"Bearer {fresh['access_token']}"}
        try:
            return await self.api.request(method, path, headers=headers, **kwargs)
        except httpx.HTTPError as exc:
            log.warning("Повторный API-запрос %s %s не удался: %s", method, path, exc)
            return None

    # ------------------------------------------------------------------ Commands
    async def handle_update(self, update: dict[str, Any]) -> None:
        message = update.get("message") or update.get("edited_message")
        if not isinstance(message, dict):
            return
        chat = message.get("chat") or {}
        chat_id = chat.get("id") if isinstance(chat, dict) else None
        text = message.get("text")
        if chat_id is None or not isinstance(text, str):
            return
        chat_id = str(chat_id)
        text = text.strip()
        if not text.startswith("/"):
            return

        head, _, rest = text.partition(" ")
        rest = rest.strip()
        command = head.split("@", 1)[0].lower()

        try:
            if command == "/start":
                await self.cmd_start(chat_id, rest, text, message, update)
            elif command == "/login":
                await self.cmd_login(chat_id, rest)
            elif command == "/tickets":
                await self.cmd_tickets(chat_id)
            elif command == "/logout":
                await self.cmd_logout(chat_id)
            elif command == "/help":
                await self.send_message(chat_id, self.help_text())
            else:
                await self.send_message(
                    chat_id, "Неизвестная команда.\n\n" + self.help_text()
                )
        except TelegramError as exc:
            log.error("Ошибка Telegram для chat_id=%s: %s", chat_id, exc)
        except Exception:  # noqa: BLE001
            log.exception("Ошибка обработки команды %s chat_id=%s", command, chat_id)

    @staticmethod
    def help_text() -> str:
        return (
            "Доступные команды:\n"
            "/login <email> <пароль> — войти в аккаунт «Ворота»\n"
            "/tickets — показать предстоящие билеты с QR-кодами\n"
            "/logout — отвязать этот чат\n"
        )

    def greeting_text(self) -> str:
        return (
            "Привет! Это бот арт-пространства «Ворота» (Калининград).\n"
            "Я пришлю ваши билеты с QR-кодами и напомню о событиях за сутки и за 2 часа до начала.\n\n"
            "Чтобы привязать аккаунт автоматически, нажмите на сайте «Привязать Telegram» — "
            "ссылка откроет этого бота и привяжет чат. Также можно войти здесь:\n\n"
            "/login <email> <пароль> — войти в аккаунт\n"
            "/tickets — предстоящие билеты и QR-коды\n"
            "/logout — отвязать чат\n\n"
            "QR-код — это ваш билет, не делитесь им с другими."
        )

    async def cmd_start(
        self,
        chat_id: str,
        payload: str,
        original_text: str,
        message: dict[str, Any],
        update: dict[str, Any],
    ) -> None:
        token = payload.split()[0] if payload else ""
        if token:
            # Forward the Telegram update to the backend webhook so the account
            # links without any public HTTPS webhook configured on our side.
            simulated = {
                "update_id": update.get("update_id", 0),
                "message": {
                    "message_id": message.get("message_id", 0),
                    "date": message.get("date", int(time.time())),
                    "chat": message.get("chat") or {"id": chat_id, "type": "private"},
                    "from": message.get("from", {}),
                    "text": original_text,
                },
            }
            try:
                resp = await self.api.post("/telegram/webhook", json=simulated)
                if resp.status_code // 100 == 2:
                    await self.send_message(
                        chat_id,
                        "Аккаунт привязан к Telegram ✅\n"
                        "Теперь уведомления и напоминания будут приходить сюда.",
                    )
                else:
                    log.warning(
                        "Webhook привязки вернул %s: %s",
                        resp.status_code,
                        error_message(resp),
                    )
                    await self.send_message(
                        chat_id,
                        "Не удалось привязать аккаунт: ссылка могла устареть. "
                        "Запросите новую ссылку на сайте или войдите через /login.",
                    )
            except httpx.HTTPError as exc:
                log.warning("Ошибка привязки Telegram: %s", exc)
                await self.send_message(
                    chat_id,
                    "Сервис «Ворота» сейчас недоступен. Попробуйте позже или войдите через /login.",
                )
        await self.send_message(chat_id, self.greeting_text())

    async def cmd_login(self, chat_id: str, rest: str) -> None:
        parts = rest.split(maxsplit=1)
        if len(parts) < 2:
            await self.send_message(
                chat_id,
                "Формат: /login <email> <пароль>\n"
                "Например: /login demo@vorota.local Demo1234!",
            )
            return
        email, password = parts[0].strip(), parts[1].strip()
        if not email or not password:
            await self.send_message(chat_id, "Нужны email и пароль: /login <email> <пароль>")
            return
        try:
            resp = await self.api.post(
                "/auth/login", json={"email": email, "password": password}
            )
        except httpx.HTTPError as exc:
            log.warning("Ошибка /auth/login: %s", exc)
            await self.send_message(chat_id, "Сервис «Ворота» сейчас недоступен, попробуйте позже.")
            return
        if resp.status_code != 200:
            await self.send_message(
                chat_id, f"Не удалось войти: {error_message(resp)}"
            )
            return
        try:
            data = resp.json()
        except ValueError:
            await self.send_message(chat_id, "Сервер вернул некорректный ответ. Попробуйте позже.")
            return
        access = data.get("access_token")
        refresh = data.get("refresh_token")
        if not access or not refresh:
            await self.send_message(chat_id, "Сервер не выдал токены. Попробуйте позже.")
            return
        user = data.get("user") if isinstance(data.get("user"), dict) else {}

        def _save(state: dict[str, Any]) -> None:
            state["chats"][chat_id] = {
                "access_token": access,
                "refresh_token": refresh,
                "email": user.get("email") or email,
                "name": user.get("name") or "",
                "user_id": user.get("id"),
                "linked_at": datetime.now(timezone.utc).isoformat(),
            }

        await self.state.update(_save)
        name = user.get("name") or user.get("email") or email
        await self.send_message(
            chat_id,
            f"Вход выполнен ✅\nВы вошли как {name} ({user.get('email') or email}).\n"
            "Теперь доступны /tickets и напоминания о событиях.",
        )

    async def cmd_tickets(self, chat_id: str) -> None:
        chat = self.state.get_chat(chat_id)
        if not chat or not chat.get("access_token"):
            await self.send_message(
                chat_id, "Сначала войдите в аккаунт: /login <email> <пароль>"
            )
            return
        resp = await self.authed_request(
            chat_id, "GET", "/me/tickets", params={"scope": "upcoming"}
        )
        if resp is None:
            await self.send_message(chat_id, "Сервис «Ворота» сейчас недоступен, попробуйте позже.")
            return
        if resp.status_code == 401:
            await self.send_message(
                chat_id, "Сессия истекла. Войдите снова: /login <email> <пароль>"
            )
            return
        if resp.status_code != 200:
            await self.send_message(
                chat_id, f"Не удалось получить билеты: {error_message(resp)}"
            )
            return
        try:
            tickets = resp.json()
        except ValueError:
            await self.send_message(chat_id, "Сервер вернул некорректный ответ. Попробуйте позже.")
            return
        if not isinstance(tickets, list) or not tickets:
            await self.send_message(chat_id, "У вас пока нет предстоящих билетов.")
            return
        await self.send_message(
            chat_id,
            f"Ваши предстоящие билеты ({len(tickets)}):"
            if len(tickets) != 1
            else "Ваш предстоящий билет:",
        )
        for ticket in tickets:
            if not isinstance(ticket, dict):
                continue
            caption = self.ticket_caption(ticket)
            qr_resp = await self.authed_request(
                chat_id, "GET", f"/tickets/{ticket.get('id')}/qr.png"
            )
            if qr_resp is not None and qr_resp.status_code == 200:
                try:
                    await self.send_photo(
                        chat_id,
                        qr_resp.content,
                        caption,
                        f"ticket-{ticket.get('id')}.png",
                    )
                    continue
                except TelegramError as exc:
                    log.warning("Не удалось отправить фото билета: %s", exc)
            # Fallback: text only if QR could not be loaded/sent.
            await self.send_message(chat_id, caption + "\n(QR-код временно недоступен)")

    @staticmethod
    def ticket_caption(ticket: dict[str, Any]) -> str:
        event = ticket.get("event") if isinstance(ticket.get("event"), dict) else {}
        ttype = ticket.get("ticket_type") if isinstance(ticket.get("ticket_type"), dict) else {}
        lines = [
            f"🎫 {event.get('title') or 'Событие'}",
            f"Когда: {format_datetime(event.get('date_start'))}",
        ]
        venue_parts = [p for p in (event.get("venue"), event.get("address")) if p]
        if venue_parts:
            lines.append("Где: " + ", ".join(str(p) for p in venue_parts))
        if ttype.get("name"):
            lines.append(f"Тип билета: {ttype['name']}")
        if ticket.get("holder_name"):
            lines.append(f"Гость: {ticket['holder_name']}")
        if ticket.get("code"):
            lines.append(f"Код: {ticket['code']}")
        return "\n".join(lines)

    async def cmd_logout(self, chat_id: str) -> None:
        existed = self.state.get_chat(chat_id) is not None

        def _remove(state: dict[str, Any]) -> None:
            state["chats"].pop(chat_id, None)

        await self.state.update(_remove)
        if existed:
            await self.send_message(
                chat_id,
                "Готово: чат отвязан от аккаунта, токены удалены. "
                "Войти снова: /login <email> <пароль>.",
            )
        else:
            await self.send_message(chat_id, "Этот чат и так не привязан к аккаунту.")

    # ------------------------------------------------------------------ Reminders
    async def reminder_loop(self) -> None:
        while True:
            try:
                await self.send_due_reminders()
            except Exception:  # noqa: BLE001
                log.exception("Ошибка в цикле напоминаний")
            await asyncio.sleep(REMINDER_INTERVAL)

    async def send_due_reminders(self) -> None:
        now = datetime.now(timezone.utc)
        chat_ids = list(self.state.data["chats"].keys())
        for chat_id in chat_ids:
            chat = self.state.get_chat(chat_id)
            if not chat or not chat.get("access_token"):
                continue
            resp = await self.authed_request(
                chat_id, "GET", "/me/tickets", params={"scope": "upcoming"}
            )
            if resp is None:
                continue
            if resp.status_code == 401:
                log.warning("Сессия chat_id=%s истекла, напоминания пропущены", chat_id)
                continue
            if resp.status_code != 200:
                log.warning(
                    "Не удалось получить билеты для chat_id=%s: %s",
                    chat_id,
                    error_message(resp),
                )
                continue
            try:
                tickets = resp.json()
            except ValueError:
                continue
            if not isinstance(tickets, list):
                continue
            for ticket in tickets:
                if not isinstance(ticket, dict):
                    continue
                event = ticket.get("event") if isinstance(ticket.get("event"), dict) else {}
                start = parse_datetime(event.get("date_start"))
                ticket_id = ticket.get("id")
                if start is None or ticket_id is None:
                    continue
                remaining = start - now
                minutes = remaining.total_seconds() / 60
                if 23 * 60 <= minutes <= 25 * 60:
                    if not self.state.has_reminder(ticket_id, "24h"):
                        await self.send_reminder(chat_id, ticket, "24h")
                elif 90 <= minutes <= 150:
                    if not self.state.has_reminder(ticket_id, "2h"):
                        await self.send_reminder(chat_id, ticket, "2h")

    async def send_reminder(
        self, chat_id: str, ticket: dict[str, Any], kind: str
    ) -> None:
        event = ticket.get("event") if isinstance(ticket.get("event"), dict) else {}
        title = event.get("title") or "Событие"
        when = format_datetime(event.get("date_start"))
        venue = event.get("venue") or "Арт-пространство «Ворота»"
        address = event.get("address") or "Калининград, ул. Литовский вал, 61"
        code = ticket.get("code") or ""

        if kind == "24h":
            text = (
                f"Напоминаем: завтра в «Воротах» — «{title}».\n"
                f"Когда: {when}\n"
                f"Где: {venue}, {address}\n"
                + (f"Код билета: {code}\n" if code else "")
                + "Покажите QR-код из /tickets на входе. До встречи!"
            )
        else:
            text = (
                f"Через 2 часа начало! «{title}»\n"
                f"Когда: {when}\n"
                f"Адрес: {address} ({venue}).\n"
                + (f"Код билета: {code}\n" if code else "")
                + "Не забудьте QR-код из /tickets — покажите его на входе."
            )
        try:
            await self.send_message(chat_id, text)
        except TelegramError as exc:
            log.warning(
                "Не удалось отправить напоминание %s ticket=%s: %s",
                kind,
                ticket.get("id"),
                exc,
            )
            return

        ticket_id = str(ticket.get("id"))

        def _mark(state: dict[str, Any]) -> None:
            sent = state["reminders_sent"].setdefault(ticket_id, [])
            if not isinstance(sent, list):
                sent = []
                state["reminders_sent"][ticket_id] = sent
            if kind not in sent:
                sent.append(kind)

        await self.state.update(_mark)
        log.info("Напоминание %s отправлено chat_id=%s ticket=%s", kind, chat_id, ticket_id)

    # -------------------------------------------------------------------- Polling
    async def poll_loop(self) -> None:
        offset: int | None = None
        while True:
            params: dict[str, Any] = {"timeout": 25, "allowed_updates": ["message", "edited_message"]}
            if offset is not None:
                params["offset"] = offset
            try:
                updates = await self.tg_call("getUpdates", data=params, timeout=40.0)
            except TelegramError as exc:
                log.warning("Ошибка getUpdates: %s", exc)
                await asyncio.sleep(5)
                continue
            except Exception:  # noqa: BLE001
                log.exception("Неожиданная ошибка getUpdates")
                await asyncio.sleep(5)
                continue
            if not isinstance(updates, list):
                await asyncio.sleep(1)
                continue
            for update in updates:
                if not isinstance(update, dict):
                    continue
                update_id = update.get("update_id")
                if isinstance(update_id, int):
                    offset = update_id + 1
                await self.handle_update(update)
            # The next getUpdates call with the new offset acknowledges the batch.

    async def run(self) -> None:
        log.info("Бот «Ворота» запущен (API_URL=%s)", API_URL)
        try:
            await asyncio.gather(self.poll_loop(), self.reminder_loop())
        finally:
            await self.close()


async def main() -> None:
    if not TELEGRAM_BOT_TOKEN:
        log.warning(
            "TELEGRAM_BOT_TOKEN не задан. Бот не запущен и ожидает настройки — "
            "укажите токен в .env (переменная TELEGRAM_BOT_TOKEN), после чего перезапустите контейнер."
        )
        # Sleep forever instead of crash-looping.
        await asyncio.Event().wait()
        return
    bot = Bot()
    await bot.run()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("Бот остановлен")
