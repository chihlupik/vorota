# Worota frontend → backend audit notes

Дата: 2026-12-17. Источник истины — код в `backend/` (не только `FRONTEND_GUIDE.md`).

## 1. Backend behavior confirmed

### API base / окружение

- Канонический базовый URL в репозитории только один и он **http**:
  `http://94.232.42.161:8000/api/v1` (демо) и `http://localhost:8000/api/v1`
  (локально), см. `backend/FRONTEND_GUIDE.md` §1.
- HTTPS-адреса в `backend/app/config.py`, `.env.example`, `docker-compose.yml`,
  README и `CONTRACT_CHANGES.md` **не объявлено**. `FRONTEND_URL` — это URL
  фронтенда, не API. Поэтому `DEFAULT_API` не меняем на «угаданный» https-URL,
  а добавляем runtime-предупреждение при `https:` + `http://`.
- CORS в `main.py`: `allow_origins=["*"]`, `allow_credentials=False`.

### Auth (`api/auth/router.py`, `services/security.py`, `api/deps.py`)

- `POST /auth/register` (201) и `POST /auth/login` → `{access_token, refresh_token, user}`.
- `POST /auth/refresh` body `{refresh_token}` → `{access_token, refresh_token}`.
- Refresh-токены — stateless JWT, в БД не хранятся и не отзываются: сервер выдаёт
  новую пару, старый refresh остаётся валидным до истечения TTL. Жёсткой ротации
  с инвалидацией нет. Тем не менее 4 параллельных refresh при истёкшем access —
  это 4 лишних запроса и гонка записи в localStorage, single-flight нужен.
- Access TTL 900 c, refresh TTL 2 592 000 c. Роли: `visitor`, `admin`.
- `GET /me`, `PATCH /me`, `POST /me/password`, `POST /auth/password/forgot`,
  `POST /auth/password/reset`, `POST /me/telegram/link` → `{deep_link}`.
- 401 на защищённых ручках: `{"error":{"code":"unauthorized","message":…}}`.

### Enums (`app/models/enums.py`)

- `OrderStatus`: `pending`, `paid`, `canceled`, `expired`, `refunded`.
- `TicketStatus`: `issued`, `used`, `canceled` — **без** `refunded`.
- `EventStatus`: `draft`, `published`, `archived`.
- `NotificationStatus`: `sent`, `failed`, `logged` — **без** `pending`/`skipped`.
- `NotificationChannel`: `email`, `telegram` — **без** `sms`.
- `PaymentProvider`: `mock`, `yookassa`.
- `EventType`: `exhibition`, `lecture`, `masterclass`, `concert`, `theatre`, `tour`, `other`.
- Пункт 7 ТЗ содержал неверные значения (`ticket.refunded`, `notify.pending/skipped`,
  `sms`). Карты статусов построены по фактическим enum'ам backend.

### Orders / payments

- `POST /orders` → 201 `OrderCreatedOut` (`id`, `number`, `items[]`,
  `total_kopecks`, `status`, `buyer_*`, `payment_provider`, `payment_id`,
  `confirmation_url`, `paid_at`, `expires_at`, `tickets[]`, `guest_token`).
- `GET /orders/{id}?token=…` → `OrderOut` (без `guest_token`); доступ по
  Bearer-владельцу или гостевому `token`.
- `POST /orders/{id}/cancel?token=…` → `OrderOut`.
- `GET /me/orders` → Page `{items,total,page,page_size}`.
- `GET /me/tickets?scope=upcoming|past` → **плоский массив** `TicketOut`.
- Mock payment (`services/payments.py`, `api/payments/router.py`):
  `confirmation_url = {base}/api/v1/payments/mock/{payment_id}`. После «Оплатить»
  backend делает 302 на `{origin}/checkout/result?order_id=…&token=…` —
  **path-based**, НЕ hash. YooKassa `return_url` — тоже
  `{FRONTEND_URL}/checkout/result?order_id=…&token=…` (path-based). Фронтенд уже
  конвертирует этот path в hash при загрузке (`knownSpaPath` в `app.js`) —
  сохранено, изменений не потребовалось.
- `services/orders.py`: `_assert_access` — владелец или
  `secrets.compare_digest(token)`.

### Tickets / QR

- `GET /tickets/{id}` — Bearer, владелец/админ.
- `GET /tickets/{id}/qr.png` — **только Bearer** (`CurrentUser`), отдаёт `image/png`.
  Query `?token=` **не поддерживается**, публичного
  `GET /public/tickets/{code}/qr.png` **нет**, поля `qr_url`/base64 в `TicketOut`
  и `PublicTicketOut` **нет**.
- В письме (`services/notifications.py`) QR встраивается inline как PNG.
- Вывод: гостевой QR без изменения backend показать нельзя — backend gap (§3).

### Catalogue / CMS

- `GET /events` → Page `EventCard`; `GET /events/{slug}` → `EventDetail`;
  `GET /pages/{slug}` → `PageOut` с `content_html`.
- Все списочные ответы, кроме `/me/tickets` и `/admin/media`, — обёртка `items`.
- Санитайзера HTML **нет**: `description_html`, `content_html` пишутся в БД как
  есть, `bleach`/`nh3` в зависимостях отсутствуют — backend gap.

### Admin

- `/admin/events` → Page[EventDetail], `/admin/orders` → Page,
  `/admin/orders/{id}`, `/admin/orders/{id}/refund` (POST), `/admin/check-in`,
  `/admin/analytics/overview`, `/admin/notifications` → Page,
  `/admin/media` → плоский массив.
- `CheckInOut.result`: `ok | already_used | invalid | canceled`.
- `NotificationLogOut`: `channel`, `recipient`, `template`, `order_id`, `status`,
  `error`, `created_at`.

### Dates / money

- Деньги — копейки (int), `0` = бесплатно.
- Даты — ISO 8601 UTC; TZ событий `Europe/Kaliningrad` (UTC+2, без DST).

### Frontend files (на момент аудита)

- `frontend/Worota.html` содержал **два** полных HTML-документа (дубли id).
- `frontend/app.js` содержал **два** последовательных IIFE (две копии приложения,
  вторая — более старая). Это не было в списке багов, но ломает всё: двойные
  обработчики, двойной `render()`, второй «Загружаем сайт…». Исправлено как fix 1b.

## 2. Fixes applied

Один коммит на фикс (fix 27 объединён с 30-31 в цепочке, 28/29/32/33 — отдельными
коммитами; см. таблицу).

| # | Commit | Summary |
|---|--------|---------|
| 1 | `9cccde5` | Удалён второй полный HTML-документ из `Worota.html`; файл заканчивается одним `</html>`. |
| 1b | `22047b8` | Удалён второй IIFE из `app.js` (дубль всего приложения, двойная инициализация). |
| 2 | `be05d54` | `console.error`, если `https:` + `http://` API. `DEFAULT_API` не менялся — канонического https в backend нет. |
| 3 | `3a9df29` | `finally { f.dataset.submitting = "0"; }` — формы больше не «залипают». |
| 4 | `7adedcf` | `showQr(id, guestToken)` через `api()`; `ticketCard` показывает кнопку только при наличии access-токена, гостю — пояснение; токен прокинут из `checkoutResult`/`orderPage`; обработчик `[data-qr]` передаёт `data-qr-token`. Полноценный гостевой QR требует backend-фикса. |
| 5 | `f272a8d` | Single-flight `refreshTokensOnce()` — 4 параллельных 401 дают один `/auth/refresh`. |
| 6 | `f91c1f4` | Неисправимый 401 → `clearTokens`, запоминание hash в `sessionStorage`, переход на `#/me` + тост; после логина — возврат на исходную страницу. |
| 6b | `6b2f355` | 401 от `/auth/*` (неверный пароль) больше не считается истёкшей сессией. |
| 6c | `5989d1a` | 401 по гостевому `?token=` не редиректит на логин — показывается ошибка backend. |
| 7 | `92eec61` | Русские подписи статусов/каналов по фактическим enum'ам (билет/заказ/событие/уведомление). |
| 8 | `403973b` | `checkoutResult` без `order_id` показывает дружелюбный экран вместо `/orders/null`. |
| 9 | `2f83551` | Роутер декодирует сегменты один раз, с fallback на битый escape. |
| 10 | `7551752` | Whitelist схем в `btn()` и в рендере `external_links` (`http(s)`, `#/`, `/`). |
| 11 | `50496be` | Активная вкладка типа в афише берётся из `afishaState`. |
| 12 | `9f97473` | Debounce поиска афиши безопасен после смены маршрута (повторный `$("#event-list")`). |
| 13 | `9780260` | 401 на запросе с `?token=` не запускает refresh. |
| 14 | `27227db` | Удалён автопредзагрузчик QR для всех билетов на `#/me`. |
| 15 | `4e9a340` | 404 и прочие ошибки на странице события различаются, добавлен «Повторить». |
| 16 | `a515393` | `logout()` из `#/me` перерисовывает страницу. |
| 17 | `3aa554c` | Native date picker пишет в текстовое поле своего `.date-entry`, сохраняя время. |
| 18 | `74df4f6` | `toIso()` строит дату с явным `+02:00`; поля формы показывают время Калининграда. |
| 19 | `e5465f7` | `money(n, {forceRubles})`; `от 0 ₽` для платного события с минимальной ценой 0; итог заказа всегда в рублях. |
| 20 | `6b210ae` | `list()` понимает `items`/`results`/`data`/массив. |
| 21 | `7fb127a` | Allowlist `HANDLED_FORMS`; неизвестные формы не блокируются. |
| 22 | `051d85b` | `#admin-form-error` в event/media/ticket-type формах и в цепочке `showError`. |
| 23 | `2709735` | После 60 попыток поллинга — ссылки в кабинет и (для гостя) в заказ. |
| 24 | `30d38ab` | `Authorization` не отправляется на `/events`, `/pages`, `/public/`, `/auth/`. |
| 25 | `4cd54d8` | `date()` не печатает `Invalid Date`, проверяет `NaN`. |
| 26 | `a9bc025` | `image()` сохраняет `data:` и protocol-relative URL. |
| 27 | `009c005` | Удалён мёртвый `about` из CMS-мапы. |
| 28 | `2a48c7a` | `#api-config` → `<button class="util-link">` + CSS. |
| 29 | `2a48c7a` | Burger: `type="button"`, `aria-expanded`, `aria-controls="nav"`. |
| 30 | `a8096be` | `aria-current="page"` синхронизируется после каждого `render()` (+ CSS). |
| 31 | `a8096be` | Lightbox: `tabindex="-1"`, фокус-трап по Tab, возврат фокуса при закрытии. |
| 32 | `2a48c7a` | `meta description`, Open Graph/Twitter, preconnect `fonts.gstatic.com` с `crossorigin`. |
| 33 | `2a48c7a` | `<noscript>` рядом с `#app`. |
| wiring | `b3d490c` | `confirm()` для отмены заказа, publish/unpublish/archive, удаления типа билета/медиа, возврата. |
| wiring | `9b6a88d` | Отмена заказа из `#/order/{id}?token=…` использует токен страницы; `[hidden]{display:none!important}` (иначе `form.stack{display:grid}` показывал все auth-формы сразу). |
| chore | `eeae340` | Cache-bust `app.js?v=20261217-8`. |
| chore | `f2d336a` | `syncActiveNav` устойчив к битым escape-последовательностям. |

Проверка: `node --check frontend/app.js` — OK. Все 14 маршрутов прогнаны в
headless-окружении (jsdom, `/tmp`, вне репозитория) — 0 ошибок в консоли,
плейсхолдер «Загружаем сайт…» нигде не остаётся. 34/34 сценарных проверок
(дубли, статусы, refresh, гостевой токен, XSS-схемы, дебаунс, даты, money,
logout, QR, data:-URL) пройдены.

## 3. Backend changes required

1. **Guest QR** (fix 4 неполный без этого): нужен публичный/гостевой доступ к PNG.
   Варианты: `GET /tickets/{id}/qr.png?token={guest_token}` (проверять
   `_assert_access`) или `GET /public/tickets/{code}/qr.png`. Сейчас фронтенд
   показывает QR авторизованному владельцу/админу, а гостю — пояснение, что QR
   в письме, и ссылку на публичную страницу билета.
2. **HTML sanitizer**: серверного allowlist-санитайзера для `description_html` /
   `content_html` нет (XSS при компрометации админки). Нужен bleach/nh3 на write.
3. **HTTPS API URL**: production HTTPS-адрес API не объявлен ни в конфиге, ни в
   README. После его появления можно обновить `DEFAULT_API`.
4. **Refresh rotation**: заявленная ротация фактически не инвалидирует старые
   refresh-токены (stateless). Если нужна реальная ротация — storage/denylist.
5. **QR в `PublicTicketOut`**: для страницы `/t/{code}` полезно отдавать QR
   (inline base64 или `qr_url`); сейчас его нет.

Backend-код не изменялся.

## 4. Remaining risks

- `DEFAULT_API` остаётся http (по ТЗ нельзя угадывать https). На https-странице
  запросы будут блокироваться mixed content; добавлен явный `console.error`.
- `description_html` / `content_html` вставляются через `innerHTML` без клиентской
  санитизации — поведение backend сохранено, риск зафиксирован.
- Гостевой QR недоступен до backend-фикса (§3.1).
- Path-based redirect `/checkout/result?...` конвертируется в hash только при
  загрузке страницы (`knownSpaPath`). Если хостинг не отдаёт SPA-fallback,
  hash-маршрут не получится — ответственность хостинга.
- Публичная страница билета показывает `holder_name` — так задумано backend'ом.

## 5. Manual QA test steps

1. `cd frontend && python3 -m http.server 8080`, открыть
   `http://localhost:8080/Worota.html`. Проверить консоль на маршрутах:
   `#/`, `#/afisha`, `#/event/<slug>`, `#/about`, `#/gallery`, `#/visit`,
   `#/me`, `#/admin`, `#/checkout/result`.
2. Дубликаты: `grep -c '<!doctype html>' Worota.html` → 1; `grep -c 'id="app"'` → 1;
   `grep -c 'id="toast"'` → 1; файл заканчивается `</html>` + newline.
3. Формы: войти, дважды подряд сохранить профиль — второй PATCH должен уйти.
4. Гость: оформить бесплатный/платный заказ без входа; на результате оплаты
   проверить билеты, пояснение про QR, отсутствие запроса `/orders/null` при
   пустом `order_id`.
5. Refresh: войти, испортить `access_token`, открыть `#/me` — ровно один
   `POST /auth/refresh`, страница рендерится. Испортить оба токена — редирект на
   `#/me` с тостом «Сессия истекла…», после логина возврат на исходный маршрут.
6. Статусы: в билетах/заказах/админке нет английских `issued/paid/pending/…`.
7. Афиша: выбрать «Концерт», уйти на «О нас», вернуться — вкладка активна,
   результаты отфильтрованы. Ввести поиск и сразу уйти — без TypeError.
8. Админ-событие: выбрать дату в native picker — текстовое поле заполняется;
   сохранить; проверить, что время трактуется как Europe/Kaliningrad (+02:00).
9. QR: авторизованный билет — «Показать QR» грузит PNG (запрос с Bearer).
   Гость — пояснение (backend gap).
10. XSS: подставить в API `confirmation_url` и `external_links[].url` значения
    `javascript:alert(1)` — ссылки должны стать `#`.
11. Отмена заказа: открыть `#/order/{id}?token=…` в чистом профиле и отменить —
    запрос должен уйти с `?token=` и вернуть 200.
