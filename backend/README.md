# Backend «Ворота»

FastAPI + PostgreSQL backend for the «Ворота» art space.

## Implemented scope

- Project skeleton, Docker setup, configuration, SQLAlchemy models and migrations.
- Auth/profile: register, login, refresh, `/me`; JWT access/refresh tokens; slowapi
  rate limits on `/auth` and order endpoints.
- Public catalogue: published events with filters/sort/pagination, event details with
  computed ticket availability, published CMS pages.
- Orders: guest/authenticated checkout, atomic `SELECT FOR UPDATE` seat reservation,
  free-order immediate issuance, mock/YooKassa payment creation, guest-token access,
  cancellation and release of reserved/sold seats.
- Tickets: personal orders/tickets, owner/admin ticket access, public ticket page,
  PNG QR codes.
- Payments: mock provider HTML page with «Оплатить»/«Отклонить», shared success
  pipeline for mock and YooKassa webhook, server-side YooKassa verification,
  amount/order checks and idempotency by `payment_id`.
- Notifications: Russian Jinja2 emails (`order_paid` with inline QR PNGs and
  `/t/{code}` links, `reminder_24h`, `refund`, `password_reset`), SMTP/MailHog and
  Telegram delivery. Missing credentials or network failures never break the
  business flow; every attempt is written to `NotificationLog`.
- Background jobs: APScheduler on FastAPI startup — pending-order expiry every
  minute and hourly `reminder_24h`.
- Admin API: events/publish, ticket types, orders and refunds, check-in,
  analytics overview, CMS pages, media upload/serve/delete and notification log.
- P1 auth extras: password forgot/reset/change, Telegram link token and bot webhook.

## Structure

```
backend/
├── app/
│   ├── main.py            # FastAPI app, CORS, error handlers, /healthz
│   ├── config.py          # Pydantic settings from environment
│   ├── db.py              # SQLAlchemy engine/session
│   ├── models/            # User, Event, TicketType, Order, Ticket, Page, Media, NotificationLog
│   ├── schemas/           # Pydantic schemas
│   ├── api/               # auth, public, admin, payments routers
│   ├── services/          # orders, payments, notifications, admin, tickets
│   ├── jobs/              # APScheduler expiry/reminder jobs
│   ├── templates/         # Jinja2 emails and mock payment page
│   └── seed/              # demo data (later phases)
├── alembic/               # migrations, including 0001_initial
├── Dockerfile
├── docker-compose.yml     # api, db (PostgreSQL 16), mailhog
├── requirements.txt
└── .env.example
```

## Run with Docker

```bash
cp .env.example .env
docker compose up --build
```

Services:

- API: <http://localhost:8000> (Swagger: <http://localhost:8000/docs>)
- Healthcheck: <http://localhost:8000/healthz>
- PostgreSQL: `localhost:5432`
- MailHog UI: <http://localhost:8025>

The API container applies `alembic upgrade head` on startup.

## Run locally

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

## Seed data

```bash
python -m app.seed
```

The command is idempotent: run it as many times as needed. It creates the
specification accounts (`admin@vorota.local / VorotaAdmin123!`,
`demo@vorota.local / Demo1234!`), eight upcoming events, two past events,
about forty demo orders, tickets and the five published CMS pages.

## Migrations

```bash
alembic upgrade head
alembic downgrade base
```

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```

Tests run against a disposable PostgreSQL cluster provided by `pgserver`.
Set `TEST_DATABASE_URL` to use an existing database instead. The suite covers
auth/roles, catalogue filters, free and paid order lifecycles, mock payments,
QR PNG, the last-ticket race (409), pending-order expiry, YooKassa webhook
idempotency, admin check-in and analytics.

## Checks

```bash
python -m compileall app alembic tests
ruff check app alembic tests
pytest
```

