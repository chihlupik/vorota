# Локальный запуск — арт-пространство «Ворота»

Frontend по умолчанию подключается к локальному API: `http://localhost:8000/api/v1`.
Для полноценной работы нужны Docker Desktop с Docker Compose и Python 3.

## Самый простой способ (из корня репозитория)

**Windows:** дважды запустите `start-local.bat`.

**macOS / Linux:**
```bash
chmod +x start-local.sh
./start-local.sh
```

Скрипт:
1. Поднимет PostgreSQL, MailHog и FastAPI из `backend/docker-compose.yml`.
2. Создаст демо-данные (администратора, посетителя, события и страницы).
3. Запустит frontend на `http://localhost:3000`.

Откройте в браузере **http://localhost:3000**. Остановить backend: из корня репозитория выполните `docker compose -f backend/docker-compose.yml down`. Frontend остановите сочетанием Ctrl+C в окне скрипта.

## Ручной запуск

Терминал 1 — backend:
```bash
cd backend
docker compose up -d --build
docker compose exec api python -m app.seed
```

Терминал 2 — frontend:
```bash
cd frontend
python -m http.server 3000
```

## Локальные адреса

- Сайт: http://localhost:3000
- API: http://localhost:8000/api/v1
- Swagger: http://localhost:8000/docs
- Проверка API: http://localhost:8000/healthz
- MailHog (перехваченные письма): http://localhost:8025

Демо-входы:
- Администратор: `admin@vorota.local` / `VorotaAdmin123!`
- Посетитель: `demo@vorota.local` / `Demo1234!`

## Настройка адреса API

По умолчанию используется локальный API. Если нужно подключиться к другому серверу, в консоли браузера выполните:
```js
localStorage.setItem('vorota_api_url', 'http://АДРЕС:8000/api/v1');
location.reload();
```
Вернуть локальный режим:
```js
localStorage.removeItem('vorota_api_url');
location.reload();
```

## Примечания

- Для платежей локально включён mock-режим; реальные списания не выполняются.
- Письма перехватываются MailHog, а не отправляются адресатам.
- Цены API хранятся в копейках, даты показываются в часовом поясе `Europe/Kaliningrad`.
- Исходный дизайн `Wawawa.html` не изменён.
