# ЗАДАНИЕ: Backend сайта арт-пространства «Ворота» (API + CMS-бэкенд + билеты + оплата)

## Роль и режим работы
Ты — senior backend-разработчик. Работай автономно: не задавай уточняющих вопросов,
принимай разумные решения и фиксируй их в DECISIONS.md. Реализуй задачи по приоритетам
P0 → P1 → P2. Контракт API ниже — ОБЯЗАТЕЛЬНЫЙ (его параллельно реализует фронтенд-команда
по тому же тексту). Менять контракт нельзя; если неизбежно — запиши изменение
в CONTRACT_CHANGES.md с обоснованием. Все тексты писем/уведомлений — на русском.

## Контекст проекта
«Ворота» — арт-пространство в Закхаймских воротах (Калининград, ул. Литовский вал 61,
работает с 2013 г., часы 09:00–21:00 без выходных, оператор — Союз фотохудожников).
Проводит выставки, лекции, мастер-классы, концерты, спектакли. Старый сайт продаёт билеты
через агрегаторы (Timepad, Kassir, Afisha.Yandex) — теряются маржа и данные о посетителях.
Цель: собственные регистрация/продажа билетов на сайте, CMS для афиши и страниц,
личный кабинет, уведомления, аналитика. Вход в само пространство свободный:
у события может НЕ быть билетов («свободный вход»), может быть бесплатная регистрация,
а может быть платный билет. Часовой пояс событий: Europe/Kaliningrad (UTC+2).

## Стек (обязательный)
Python 3.12, FastAPI, SQLAlchemy 2.x (sync) + PostgreSQL 16, Alembic (миграции),
Pydantic v2, APScheduler (фоновые задачи in-process), passlib[bcrypt], PyJWT,
yookassa (официальный SDK), qrcode[pil], Jinja2 (письма + mock-страница оплаты),
slowapi (rate limit), pytest + httpx, ruff. Docker-compose: api + db + mailhog.
Структура: app/{main,config,db,models,schemas,api/{auth,public,admin,payments},
services,jobs,templates,seed}. Запуск: uvicorn, порт 8000. Префикс API: /api/v1.
CORS: разрешить http://localhost:3000. Healthcheck: GET /healthz.
OpenAPI: /api/v1/openapi.json, Swagger: /docs.

## Общие правила контракта
- JSON; деньги — целые копейки (RUB); даты — ISO 8601 UTC (фронт сам конвертирует в TZ).
- Auth: JWT. access 15 мин (Authorization: Bearer), refresh 30 дней. Роли: visitor | admin.
- Пагинация: ?page=1&page_size=20 → {"items":[...], "total", "page", "page_size"}.
- Ошибки: {"error":{"code","message","details"?}}; 422 validation_error c details=[{field,message}].
  Коды: 400/401/403/404/409 (конфликт, напр. нет мест)/422.
- Enum: event.type: exhibition|lecture|masterclass|concert|theatre|tour|other;
  event.status: draft|published|archived; order.status: pending|paid|canceled|expired|refunded;
  ticket.status: issued|used|canceled; payment.provider: mock|yookassa.

## Модели данных
User: id, email(unique), password_hash, name, phone?, role, telegram_chat_id?,
  notify_email(bool), notify_telegram(bool), created_at.
Event: id, slug(unique), title, subtitle?, type, description_html, cover_url, gallery_urls[],
  venue, address, date_start, date_end?(для выставок-периодов), age_limit("0+".."18+"),
  status, external_links[{platform: timepad|kassir|yandex_afisha, url}],
  seo_title?, seo_description?, created_at, updated_at.
  MVP: одно событие = одна дата/время ИЛИ период (выставка). Сеансы — P2.
TicketType: id, event_id, name, price_kopecks(0=бесплатно), quantity_total(null=безлимит),
  quantity_sold, quantity_reserved, per_order_limit(default 6), sales_start?, sales_end?.
  Вычисляемые: quantity_left = total - sold - reserved (null если безлимит),
  sales_active (now в окне продаж; sales_end по умолчанию = date_start, для выставок = date_end).
  ПРАВИЛО: ticket_types пуст → «Свободный вход», регистрация/покупка недоступны.
Order: id, number("VR-000123"), user_id?, event_id, items[{ticket_type_id,name,quantity,price_kopecks}],
  total_kopecks, status, buyer_name, buyer_email, buyer_phone?, consent_at,
  guest_token(секрет для гостевого доступа, выдаётся ТОЛЬКО при создании),
  payment_provider?, payment_id?, confirmation_url?, paid_at?, expires_at(pending: +15 мин),
  reminder_sent_at?, created_at.
Ticket: id, order_id, event_id, ticket_type_id, code(secrets.token_urlsafe(24), unique),
  holder_name, status, used_at?, used_by_admin_id?. QR-контент = сам code (строка).
Page: slug(unique: about|organizatoram|faq|contacts|offer|...), title, content_html,
  status(draft|published), seo_title?, seo_description?, updated_at.
Media: id, url, alt, created_at. NotificationLog: id, channel(email|telegram), recipient,
  template, order_id?, status(sent|failed|logged), error?, created_at.

## Эндпоинты — ПУБЛИЧНЫЕ
GET  /events — только published; фильтры: type, q(поиск по названию), date_from, date_to,
     price(free|paid), sort(date_asc|date_desc|price_asc), page, page_size.
     Карточка: id, slug, title, type, cover_url, date_start, date_end, venue,
     min_price_kopecks, is_free.
GET  /events/{slug} — полный Event + ticket_types[с quantity_left, sales_active] + external_links.
GET  /pages/{slug} — только published.
POST /auth/register {email,password,name} → {access_token,refresh_token,user}
POST /auth/login {email,password} → то же
POST /auth/refresh {refresh_token} → {access_token,refresh_token}
POST /auth/password/forgot {email} / POST /auth/password/reset {token,new_password} (P1)
GET  /me / PATCH /me {name,phone,notify_email,notify_telegram} (Bearer)
POST /me/password {old,new} (P1)
POST /orders — Bearer опционален (гость допускается). Тело:
     {event_id, items:[{ticket_type_id,quantity}], buyer:{name,email,phone?}, consent:true}
     Логика: валидация лимитов/окна продаж/вместимости; атомарный резерв мест
     (транзакция + блокировка строк). total=0 → сразу paid, выпустить билеты, отправить
     подтверждение. total>0 → pending + создать платёж провайдера → payment.confirmation_url.
     Ответ 201: Order целиком, включая guest_token и tickets[] (если paid).
     Если Bearer есть и email совпадает — привязать к user. 409 если мест не хватает.
GET  /orders/{id} — владелец (Bearer) ИЛИ ?token=guest_token. Для поллинга статуса оплаты.
POST /orders/{id}/cancel — доступ как выше. pending → canceled+освободить резерв;
     paid и total=0 и событие в будущем → canceled (билеты canceled, места вернуть);
     paid и total>0 → 400 (возврат только через админа).
GET  /me/orders (пагинация) / GET /me/tickets?scope=upcoming|past
GET  /tickets/{id} — владелец/admin.
GET  /public/tickets/{code} — публичная страница билета из письма: ticket+event+venue,
     без чувствительных данных. Используется фронтом на /t/{code}.
POST /payments/webhook/yookassa — без auth; КАЖДЫЙ вебхук верифицировать повторным
     запросом платежа в API ЮKassa (не доверять телу); идемпотентность по payment_id;
     сверять сумму и order_id; при succeeded → order paid → билеты → уведомления.
GET  /payments/mock/{payment_id} — только при PAYMENT_PROVIDER=mock: простая HTML-страница
     «Тестовая оплата заказа VR-…: [Оплатить] [Отклонить]». POST-действия прогоняют ТОТ ЖЕ
     пайплайн, что и вебхук, затем 302 на {FRONTEND_URL}/checkout/result?order_id=…&token=…
POST /me/telegram/link → {deep_link: t.me/<bot>?start=<token>} (P1)
POST /telegram/webhook — бот обрабатывает /start <token> → сохраняет chat_id (P1)

## Эндпоинты — АДМИН (Bearer + role=admin), префикс /admin
GET/POST /admin/events (все статусы, фильтры status/type/q), GET/PATCH/DELETE /admin/events/{id}
  (DELETE = archive), POST /admin/events/{id}/publish | /unpublish.
POST /admin/events/{id}/ticket-types, PATCH/DELETE /admin/ticket-types/{id}.
GET /admin/orders?status&event_id&q (пагинация), GET /admin/orders/{id},
POST /admin/orders/{id}/refund (P1: статус refunded, билеты canceled, места вернуть,
  уведомление; реальный возврат через API ЮKassa — P1).
POST /admin/check-in {code} → {result: ok|already_used|invalid|canceled, ticket?, event?}
  ok → ticket.used, used_at, used_by. already_used — вернуть used_at.
GET /admin/analytics/overview?from&to → {revenue_kopecks, orders_created, orders_paid,
  tickets_sold(платные билеты), registrations(бесплатные билеты), checkins(used),
  conversion(orders_paid/orders_created), sales_by_day:[{date,revenue_kopecks,tickets}],
  top_events:[{event_id,title,tickets,revenue_kopecks}]}
GET/POST /admin/pages, GET/PATCH/DELETE /admin/pages/{slug}
POST /admin/media (multipart: file, alt; jpeg/png/webp ≤10MB) → Media; GET/DELETE /admin/media.
  Раздача файлов: /media/... (локальная папка uploads, volume в docker).
GET /admin/notifications?channel&status (лог доставки, пагинация).

## Сервисы и поведение
1. Резерв мест: reserved при создании pending; paid → sold++, reserved--; expired/canceled →
   reserved--. Гонки исключить транзакцией SELECT FOR UPDATE; покрыть тестом параллельных покупок.
2. Джобы (APScheduler): ежеминутно — expired для pending старше 15 мин; ежечасно — reminder_24h:
   билеты paid-заказов событий с date_start ∈ [now+23h, now+25h], один раз (reminder_sent_at).
3. Уведомления: шаблоны order_paid (билеты + QR-картинка каждого билета + ссылка
   {FRONTEND_URL}/t/{code}), reminder_24h, event_canceled(P1), refund(P1). Каналы: email (SMTP;
   dev — MailHog) и Telegram (если привязан и notify_telegram). КРИТИЧНО: если SMTP/бот не
   настроены — не падать, писать NotificationLog со status=logged (демо работает без ключей).
4. Оплата: PAYMENT_PROVIDER=mock|yookassa. yookassa: тестовые shop_id/secret_key из env,
   создание платежа с confirmation redirect на /checkout/result, чек 54-ФЗ — P2.
5. Безопасность: bcrypt, JWT_SECRET из env, rate limit на /auth и /orders, валидация всего,
   consent_at фиксировать (152-ФЗ), секреты только в .env.
6. QR: генерация PNG (эндпоинт GET /tickets/{id}/qr.png для владельца/admin + вложение в письмо).

## Приоритеты
P0 (обязательный минимум): каркас+docker+миграции; каталог events/pages; auth; orders
  (платные и бесплатные) + резервы + expiry; mock-провайдер + ЮKassa (тест) + вебхук;
  билеты с code/QR; email-подтверждение (или logged); админ CRUD events/ticket-types/pages/media;
  check-in; seed-данные; OpenAPI; README.
P1 (остальной обязательный объём ТЗ): Telegram-привязка и уведомления; reminder_24h;
  analytics/overview; refund; password reset; лог уведомлений; сортировки/фильтры полностью;
  pytest ≥15 (auth, lifecycle free/paid, вебхук-идемпотентность, гонка мест, expiry, check-in).
P2 (опционально): агрегаторы (импорт CSV продаж в аналитику, вебхук-заглушка), промокоды,
  PDF-билет, сеансы событий, «свободная цена»/пожертвование, EN-версия контента.

## Seed-данные (обязательны, make seed / команда python -m app.seed)
Пользователи: admin@vorota.local / VorotaAdmin123! (admin), demo@vorota.local / Demo1234! (visitor).
События (published, даты — будущее относительно декабря 2026, TZ Калининград):
1. Фотовыставка «Там, за туманами…» — exhibition, 10.12.2026–15.01.2027, БЕЗ ticket_types
   (свободный вход).
2. Выставка живописи «Свет и цвет» — exhibition, 20.12.2026–25.01.2027; типы: Входной 30000,
   Льготный 15000; по 200 шт.
3. Лекция «Как читать фотографию» — lecture, 22.12.2026 19:00; тип «Регистрация» 0, 40 мест.
4. Мастер-класс «Цианотипия: солнечные отпечатки» — masterclass, 28.12.2026 12:00; 90000, 12 мест.
5. Концерт «Музыкальная гостиная» — concert, 10.01.2027 18:00; 60000/40000, 60 мест.
6. Гастроли спектакля «Красный фонарь» — theatre, 16.01.2027 19:00; 80000, 80 мест;
   external_links: [{platform: timepad, url: https://example.com/timepad-krasny-fonar}].
7. Творческая встреча с фотохудожником Юрием Чернышовым — lecture, 09.01.2027 18:00;
   «Регистрация» 0, 50 мест.
8. Фотосеминар «Пески времени» (Балтийская коса) — tour, 13.02.2027 09:00; 250000, 15 мест.
Плюс 2 прошедших события (ноябрь 2026) и ~40 демо-заказов/билетов за последние 30 дней
(часть used) — чтобы аналитика и графики были непустыми. Обложки — локальные плейсхолдеры
или picsum.photos с alt. Страницы: about (история Закхаймских ворот, с 2013), organizatoram
(аренда зала), faq (в т.ч. «вход свободный»), contacts (Литовский вал 61, 09:00–21:00,
info@vorotagallery.ru), offer (оферта+согласие 152-ФЗ, текст-заглушка).

## .env.example
DATABASE_URL, JWT_SECRET, ACCESS_TTL=900, REFRESH_TTL=2592000,
FRONTEND_URL=http://localhost:3000, EVENT_TIMEZONE=Europe/Kaliningrad,
PAYMENT_PROVIDER=mock, YOOKASSA_SHOP_ID=, YOOKASSA_SECRET_KEY=,
SMTP_HOST=mailhog, SMTP_PORT=1025, SMTP_FROM=info@vorotagallery.ru,
TELEGRAM_BOT_TOKEN=, TELEGRAM_BOT_USERNAME=, MEDIA_DIR=./uploads

## Критерии приёмки (проверь сам перед сдачей)
1. docker compose up + seed → API на :8000, /docs живой.
2. curl-сценарий: GET /events → GET /events/{slug} → POST /orders (2 билета мастер-класса) →
   confirmation_url mock → «Оплатить» → GET /orders/{id} = paid, tickets[].code есть →
   GET /public/tickets/{code} работает → в MailHog письмо с QR.
3. Бесплатная лекция: POST /orders total=0 → сразу paid + билет.
4. Админ: логин admin → создать событие → publish → видно в GET /events.
5. check-in: ok → повтор already_used. 6. Просроченный pending освобождает места.
7. pytest зелёный. 8. Повторный вебхук не создаёт дубль билетов.

## Артефакты сдачи
Репозиторий backend/ (docker-compose.yml, .env.example, README: запуск/сиды/тесты/ЮKassa
тест-ключи), DECISIONS.md, CONTRACT_CHANGES.md (пустой, если не было), отчёт: что готово по
P0/P1/P2, как запустить, известные ограничения.