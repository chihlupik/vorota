#!/usr/bin/env bash
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
echo "[1/3] Запускаю backend, PostgreSQL и MailHog..."
docker compose -f backend/docker-compose.yml up -d --build
echo "[2/3] Подготавливаю демо-данные..."
docker compose -f backend/docker-compose.yml exec api python -m app.seed
echo "[3/3] Запускаю сайт: http://localhost:3000"
cd "$ROOT/frontend"
python3 -m http.server 3000
