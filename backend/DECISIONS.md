# Решения по backend (Phase 1)

## Драйвер и URL БД

Используется синхронный SQLAlchemy 2.x с драйвером `psycopg` 3.
`DATABASE_URL` имеет вид `postgresql+psycopg://...`. В docker-compose хост БД — `db`,
при локальном запуске — `localhost`.

## Enum-типы

Все перечисления из контракта (`event.type`, `event.status`, `order.status`,
`ticket.status`, `payment.provider` и т. д.) реализованы как `SAEnum` с
`native_enum=False`: в PostgreSQL они хранятся как `VARCHAR` с CHECK-ограничением.
Это упрощает миграции и позволяет добавлять значения без `ALTER TYPE`.

## JSON-поля

`Event.gallery_urls`, `Event.external_links`, `Order.items` хранятся в `JSONB`.
Списки по умолчанию пустые (`[]`), структура элементов валидируется схемами Pydantic
на уровне API в следующих фазах.

## Токены и уникальность

- `Order.guest_token` — уникальный секрет гостевого доступа (выдаётся только при создании).
- `Order.payment_id` — уникальный индекс для идемпотентности вебхуков ЮKassa.
- `Ticket.code` — уникальный код билета (`secrets.token_urlsafe(24)`), он же контент QR.

## Вычисляемые поля TicketType

`quantity_left` и `sales_active` реализованы как Python-свойства модели, а не колонки.
`sales_end` по умолчанию берётся из `event.date_end` (для выставок) или
`event.date_start`. `quantity_left` не уходит в минус.

## Ошибки API

Единый формат `{"error":{"code","message","details"?}}`. Обработчики покрывают
400/401/403/404/409/422; для 422 `details` — список `{field,message}`.
Код ошибки для стандартных HTTP-статусов задаётся централизованно в `app/main.py`.

## Docker

API-контейнер при старте выполняет `alembic upgrade head`, затем запускает uvicorn на
порту 8000. PostgreSQL 16 и MailHog подняты отдельными сервисами. Медиа хранится в
`./uploads`, смонтированной в контейнер как volume.
