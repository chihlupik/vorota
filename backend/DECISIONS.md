# Решения по backend (Phase 1–3)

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

## JWT и пароли

Access-токен живёт `ACCESS_TTL` (900 секунд), refresh — `REFRESH_TTL`
(2 592 000 секунд). В токене хранятся `sub`, `type`, `role`, `iat`, `exp`.
Refresh-токены не отзываются через БД (stateless MVP), но каждый refresh выдаёт
новую пару. Пароли — bcrypt через passlib; длина ограничена 72 байтами из-за
ограничения bcrypt.

## Email-адреса `.local`

Сид-пользователи из ТЗ используют домен `vorota.local`. `email-validator`
считает `.local` специальным доменом RFC 6762 и отклоняет его, поэтому в
`app/schemas/types.py` добавлен тип `EmailAddress`: обычные адреса проходят полную
проверку, а `.local` — упрощённую синтаксическую (без DNS-проверки).

## Rate limiting

slowapi подключён как in-process limiter (ключ — IP клиента). Лимиты:
регистрация/логин — 10/мин, refresh — 30/мин, создание заказа — 20/мин,
просмотр заказа — 120/мин, отмена — 30/мин. Превышение возвращает 429 в общем
формате ошибки.

## Каталог

`price=free` означает, что у события нет типов билетов либо минимальная цена
равна 0; `price=paid` — минимальная цена больше 0. `min_price_kopecks=null` для
событий со свободным входом. Фильтр `date_from`/`date_to` использует пересечение
периода события (`date_end` или `date_start`) с запрошенным интервалом.

## Резерв и заказы

Типы билетов блокируются через `SELECT ... FOR UPDATE` в порядке возрастания id,
счётчики `quantity_reserved`/`quantity_sold` меняются в той же транзакции.
Номер заказа сначала временный (`VR-TMP-...`), после `flush` заменяется на
`VR-{id:06d}`. Гостевой токен (`secrets.token_urlsafe(32)`) возвращается только в
ответе на создание заказа; GET-ответы его не содержат. Бесплатный заказ сразу
переводится в `paid`, резерв переходит в sold, выпускаются билеты с
`code=secrets.token_urlsafe(24)`.

Отмена: pending освобождает reserved; бесплатный paid-заказ отменяется только если
событие ещё не прошло и нет использованных билетов, при этом sold уменьшается, а
билеты получают статус canceled; платный paid-заказ возвращает 400 (возврат — через
админа/платёжный провайдер в следующих фазах).

## Платёжные провайдеры

`PAYMENT_PROVIDER=mock` создаёт локальный `payment_id` и confirmation_url на
`/api/v1/payments/mock/{payment_id}`. `PAYMENT_PROVIDER=yookassa` использует
официальный SDK, создаёт redirect-платёж и return_url на
`{FRONTEND_URL}/checkout/result`. Вебхук и HTML-страница mock-оплаты относятся к
следующей фазе (payments).

## Платежи и идемпотентность (Phase 3)

Mock-страница и вебхук ЮKassa используют один сервис
`process_payment_result`: блокировка заказа по `payment_id`, ранний выход для
`paid/refunded`, проверка суммы и `order_id`, перенос `reserved → sold`,
выпуск билетов и уведомления. Вебхук читает из тела только id платежа, а статус,
сумму и `metadata.order_id` запрашивает заново через `Payment.find` ЮKassa.
Отклонение mock-платежа освобождает резерв и переводит заказ в `canceled`.

## Уведомления

SMTP отправляется через `smtplib`, Telegram — через Bot API (`httpx`). Шаблоны
хранятся в `app/templates` (Jinja2, русский язык). Для `order_paid` QR-коды
встраиваются в письмо как `multipart/related` PNG с `cid`, а в HTML есть ссылки
`{FRONTEND_URL}/t/{code}`. Любая ошибка SMTP/Telegram перехватывается и пишется в
`NotificationLog` (`sent`, `failed` или `logged` при отсутствии настроек).

## Фоновые задачи

APScheduler запускается в lifespan FastAPI (in-process). Ежеминутная задача
истекает `pending`-заказы старше 15 минут (или с наступившим `expires_at`) и
уменьшает `quantity_reserved`. Ежечасная задача ищет `paid`-заказы событий с
`date_start` в окне `[now+23h, now+25h]`, отправляет `reminder_24h` и фиксирует
`reminder_sent_at`, чтобы повторной отправки не было.

## Админка и P1-токены

Админ-роутер целиком закрыт зависимостью `require_admin`. Удаление события —
архивация. Удаление типа билета запрещено при наличии продаж/резервов.
Возврат доступен только для `paid`: билеты отменяются, `quantity_sold`
уменьшается, заказ получает `refunded`, отправляется уведомление. Медиа
сохраняются в `MEDIA_DIR` со случайным именем и раздаются статикой `/media`.
Ссылки сброса пароля и привязки Telegram — короткоживущие JWT (`password_reset`,
`telegram_link`), поэтому отдельные таблицы токенов не нужны.

