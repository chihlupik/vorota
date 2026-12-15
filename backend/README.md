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
│   ├── services/          # business logic (later phases)
│   ├── jobs/              # APScheduler jobs (later phases)
│   ├── templates/         # Jinja2 email/payment templates (later phases)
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

## Migrations

```bash
alembic upgrade head
alembic downgrade base
```

## Checks

```bash
python -m compileall app alembic
ruff check app
```
