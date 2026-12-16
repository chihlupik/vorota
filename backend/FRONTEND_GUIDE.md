# Руководство для фронтенда: интеграция с API «Ворота»

Это практическое руководство по подключению клиентской части (сайта и админ-панели) к
backend-API арт-пространства «Ворота». Здесь описаны базовые правила, авторизация и
пошаговые сценарии с примерами запросов и ответов.

## 1. Базовые адреса

| Окружение | Базовый URL API | Swagger UI | MailHog |
| --- | --- | --- | --- |
| Демо-сервер | `http://94.232.42.161:8000/api/v1` | http://94.232.42.161:8000/docs | http://94.232.42.161:8025 |
| Локально | `http://localhost:8000/api/v1` | http://localhost:8000/docs | http://localhost:8025 |

- Все эндпоинты ниже указаны **без** префикса `/api/v1`, если не сказано иное.
  Например, `GET /events` — это `GET http://localhost:8000/api/v1/events`.
- Формат данных — JSON (`Content-Type: application/json`), кроме загрузки файлов
  (`multipart/form-data`) и картинок QR (`image/png`).
- Файлы, загруженные в медиатеку, раздаются по пути `/media/{имя_файла}` от корня
  сервера: `http://94.232.42.161:8000/media/...` или `http://localhost:8000/media/...`.
- Проверка доступности сервера: `GET /healthz` (вне префикса `/api/v1`) возвращает
  `{"status":"ok"}`.
- CORS по умолчанию разрешает `http://localhost:3000` и адрес из переменной
  `FRONTEND_URL`.

### Деньги и даты

- **Все цены и суммы — целые числа в копейках** (`price_kopecks`, `total_kopecks`,
  `min_price_kopecks`, `revenue_kopecks`). В рублях: `15000` = `150,00 ₽`.
  Делите на 100 только при отображении и никогда не передавайте рубли обратно в API.
  `0` означает бесплатный билет/регистрацию.
- **Даты — ISO 8601 в UTC** (`2026-12-20T10:00:00Z`). Часовой пояс событий —
  `Europe/Kaliningrad` (UTC+2, без перехода на летнее время). Преобразуйте дату в
  местное время на клиенте, например через `Intl.DateTimeFormat` с
  `timeZone: "Europe/Kaliningrad"`.
- Списки возвращаются в обёртке пагинации:
  `{"items": [...], "total": 12, "page": 1, "page_size": 20}`.
  Параметры `page` (с 1) и `page_size` (1–100, по умолчанию 20).

## 2. Авторизация: JWT Bearer

Схема простая: получаем пару токенов, access-токен отправляем в заголовке
`Authorization: Bearer <access_token>`, а при истечении обновляем пару через refresh.

- **access-токен** живёт 15 минут (`ACCESS_TTL=900`).
- **refresh-токен** живёт 30 дней (`REFRESH_TTL=2592000`).
- Роль пользователя: `visitor` (посетитель) или `admin` (администратор).
- Refresh-токен **не** отправляется в заголовке `Authorization` — только в теле
  запроса `POST /auth/refresh`.

### Вход

`POST /auth/login`

```json
{
  "email": "demo@vorota.local",
  "password": "Demo1234!"
}
```

Ответ `200 OK`:

```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": 2,
    "email": "demo@vorota.local",
    "name": "Демо-пользователь",
    "phone": null,
    "role": "visitor",
    "telegram_chat_id": null,
    "notify_email": true,
    "notify_telegram": false,
    "created_at": "2026-12-16T09:00:00Z"
  }
}
```

### Регистрация

`POST /auth/register` — создаёт посетителя (`role: "visitor"`) и сразу возвращает
такую же структуру, как `POST /auth/login` (статус `201 Created`).

```json
{
  "email": "new-user@example.com",
  "password": "StrongPass123!",
  "name": "Новый посетитель"
}
```

Требования к паролю: от 8 символов и не более 72 байт в UTF-8.

### Обновление токенов

`POST /auth/refresh`

```json
{
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

Ответ `200 OK`:

```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

Сохраните **оба** новых токена. Если refresh вернул `401` с кодом `invalid_token`,
очистите токены и отправьте пользователя на страницу входа.

### Профиль

- `GET /me` — текущий пользователь (нужен Bearer). Ответ — объект `user`, как выше.
- `PATCH /me` — частичное обновление:

```json
{
  "name": "Обновлённое имя",
  "phone": "+7 921 111-22-33",
  "notify_email": false,
  "notify_telegram": true
}
```

- `POST /me/password` — смена пароля: `{"old": "СтарыйПароль1", "new": "НовыйПароль1"}`.
- `POST /auth/password/forgot` — запрос сброса: `{"email": "..."}` (ответ
  `{"status": "ok"}` приходит всегда, даже если аккаунта нет).
- `POST /auth/password/reset` — сброс по токену из письма:
  `{"token": "...", "new_password": "..."}`.
- `POST /me/telegram/link` — ссылка для привязки Telegram: `{"deep_link": "https://t.me/..."}`.

### Пример обёртки для запросов

```ts
async function apiFetch(path: string, options: RequestInit = {}) {
  const access = localStorage.getItem("access_token");
  const headers = new Headers(options.headers);

  if (!options.body || !(options.body instanceof FormData)) {
    // Для FormData Content-Type выставит браузер сам (с boundary).
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
  }
  if (access) headers.set("Authorization", `Bearer ${access}`);

  const response = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (response.status === 401 && !path.startsWith("/auth/")) {
    const refreshed = await refreshTokens();
    if (refreshed) {
      return apiFetch(path, options); // повторить запрос с новым access-токеном
    }
    logout();
  }
  return response;
}
```

Ограничения частоты запросов (по IP): логин и регистрация — 10/мин, refresh — 30/мин,
создание заказа — 20/мин, отмена заказа — 30/мин. При превышении возвращается
`429 too_many_requests`.

## 3. Единый формат ошибок

Любая ошибка API (кроме бинарных и редиректов оплаты) имеет одинаковую структуру:

```json
{
  "error": {
    "code": "not_enough_tickets",
    "message": "Недостаточно билетов «Входной»: осталось 1",
    "details": [
      { "field": "items", "message": "Входной" }
    ]
  }
}
```

- `code` — машиночитаемый код ошибки (по нему удобно ветвить логику);
- `message` — текст на русском, его можно показать пользователю;
- `details` — необязательный массив уточнений, обычно для `422` и конфликтов.

Пример ошибки валидации `422 Unprocessable Entity`:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Ошибка валидации данных",
    "details": [
      { "field": "buyer.email", "message": "value is not a valid email address" },
      { "field": "consent", "message": "Value error, Необходимо согласие на обработку персональных данных" }
    ]
  }
}
```

Основные HTTP-статусы и коды:

| Статус | Типичный `code` | Когда возникает |
| --- | --- | --- |
| 400 | `bad_request`, `invalid_ticket_type`, `limit_exceeded`, `cancel_not_allowed` | неверный диапазон дат, билет не из этого события, превышен лимит на заказ |
| 401 | `unauthorized`, `invalid_credentials`, `invalid_token` | нет/истёк access-токен, неверная пара email/пароль, плохой refresh |
| 403 | `forbidden` | нет прав: чужой заказ/билет или вход в админку без роли `admin` |
| 404 | `not_found` | событие, страница, заказ, билет или платёж не найдены |
| 409 | `not_enough_tickets`, `sales_closed`, `email_taken`, `slug_taken`, `amount_mismatch` | мест не хватает, продажи закрыты, email/slug занят |
| 422 | `validation_error` | не прошла валидация тела/query-параметров |
| 429 | `too_many_requests` | превышен лимит запросов |
| 500 | `internal_error` | внутренняя ошибка сервера |

## 4. Афиша событий

### 4.1. Список и фильтрация

`GET /events` — возвращает только опубликованные события (`status: "published"`).

Query-параметры:

| Параметр | Значения | Описание |
| --- | --- | --- |
| `type` | `exhibition`, `lecture`, `masterclass`, `concert`, `theatre`, `tour`, `other` | тип события |
| `q` | строка | поиск по названию (без учёта регистра) |
| `date_from`, `date_to` | ISO 8601 | интервал дат: событие пересекается с интервалом; `date_from > date_to` даёт `400` |
| `price` | `free`, `paid` | `free` — нет типов билетов или минимальная цена `0`; `paid` — минимальная цена больше 0 |
| `sort` | `date_asc` (по умолчанию), `date_desc`, `price_asc` | сортировка; при `price_asc` события со свободным входом идут в конце |
| `page`, `page_size` | 1…, 1–100 | пагинация |

Пример:

```http
GET /api/v1/events?type=exhibition&price=paid&sort=date_asc&page=1&page_size=20
```

Ответ `200 OK`:

```json
{
  "items": [
    {
      "id": 2,
      "slug": "svet-i-cvet",
      "title": "Выставка живописи «Свет и цвет»",
      "type": "exhibition",
      "cover_url": "https://picsum.photos/seed/svet-i-cvet/1200/800",
      "date_start": "2026-12-20T10:00:00Z",
      "date_end": "2027-01-25T19:00:00Z",
      "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
      "min_price_kopecks": 15000,
      "is_free": false
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 20
}
```

Важно для карточки:

- `is_free: true` и `min_price_kopecks: null` — у события нет типов билетов
  («свободный вход») **или** есть только бесплатные типы;
- `min_price_kopecks` — минимальная цена среди типов билетов, в копейках.

### 4.2. Детальная страница события

`GET /events/{slug}`

```http
GET /api/v1/events/svet-i-cvet
```

Ответ `200 OK`:

```json
{
  "id": 2,
  "slug": "svet-i-cvet",
  "title": "Выставка живописи «Свет и цвет»",
  "subtitle": "Живопись и графика художников Северо-Запада",
  "type": "exhibition",
  "description_html": "<p>«Свет и цвет» — выставка о том, как меняется пространство...</p>",
  "cover_url": "https://picsum.photos/seed/svet-i-cvet/1200/800",
  "gallery_urls": [
    "https://picsum.photos/seed/svet-i-cvet-1/1200/800",
    "https://picsum.photos/seed/svet-i-cvet-2/1200/800",
    "https://picsum.photos/seed/svet-i-cvet-3/1200/800"
  ],
  "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
  "address": "Калининград, ул. Литовский вал, 61",
  "date_start": "2026-12-20T10:00:00Z",
  "date_end": "2027-01-25T19:00:00Z",
  "age_limit": "6+",
  "status": "published",
  "external_links": [
    { "platform": "timepad", "url": "https://example.com/timepad-svet-i-cvet" },
    { "platform": "kassir", "url": "https://example.com/kassir-svet-i-cvet" }
  ],
  "seo_title": "Выставка живописи «Свет и цвет» — «Ворота», Калининград",
  "seo_description": "Живопись и графика художников Северо-Запада",
  "ticket_types": [
    {
      "id": 3,
      "name": "Входной",
      "price_kopecks": 30000,
      "quantity_total": 200,
      "quantity_left": 198,
      "per_order_limit": 6,
      "sales_start": null,
      "sales_end": "2027-01-25T19:00:00Z",
      "sales_active": true
    },
    {
      "id": 4,
      "name": "Льготный",
      "price_kopecks": 15000,
      "quantity_total": 200,
      "quantity_left": 200,
      "per_order_limit": 6,
      "sales_start": null,
      "sales_end": "2027-01-25T19:00:00Z",
      "sales_active": true
    }
  ],
  "created_at": "2026-12-15T10:00:00Z",
  "updated_at": "2026-12-15T10:00:00Z"
}
```

Как использовать поля при рендере:

- `description_html` и `content_html` страниц — готовый HTML, его нужно выводить как
  разметку (при доверии к админке; при необходимости санитизируйте на клиенте);
- `ticket_types: []` — свободный вход, кнопку покупки/регистрации показывать не нужно;
- тип с `price_kopecks: 0` — бесплатная регистрация (бесплатный заказ);
- `quantity_left` — сколько осталось с учётом проданных и зарезервированных мест
  (`null` — без ограничения);
- `sales_active: false` — продажа/регистрация на этот тип закрыта или ещё не началась;
- учитывайте `per_order_limit` в счётчике количества на форме.

### 4.3. Статические страницы CMS

`GET /pages/{slug}` — публичная страница только в статусе `published`
(`about`, `organizatoram`, `faq`, `contacts`, `offer`). Черновик вернёт `404`.

Ответ `200 OK`:

```json
{
  "id": 1,
  "slug": "about",
  "title": "О пространстве",
  "content_html": "<article><h1>Арт-пространство «Ворота»</h1>...</article>",
  "status": "published",
  "seo_title": "Арт-пространство «Ворота» — история Закхаймских ворот",
  "seo_description": "Арт-пространство «Ворота» в Закхаймских воротах Калининграда...",
  "updated_at": "2026-12-15T10:00:00Z"
}
```

## 5. Оформление заказа: бесплатный и платный

`POST /orders` — создаёт заказ. Bearer-токен **необязателен**: заказ может оформить
гость. Если заголовок `Authorization` передан и email покупателя совпадает с email
пользователя в аккаунте, заказ привяжется к пользователю (`user_id`) и появится в
`GET /me/orders`.

### 5.1. Тело запроса (общее для обоих случаев)

```json
{
  "event_id": 2,
  "items": [
    { "ticket_type_id": 3, "quantity": 2 }
  ],
  "buyer": {
    "name": "Иван Петров",
    "email": "ivan.petrov@example.com",
    "phone": "+7 921 100-10-01"
  },
  "consent": true
}
```

Правила валидации:

- `consent` обязан быть `true` (согласие на обработку персональных данных);
- `items` — непустой список, типы билетов внутри заказа не должны повторяться;
- все `ticket_type_id` должны принадлежать событию `event_id`;
- `quantity` каждого типа не больше `per_order_limit` и не больше `quantity_left`;
- продажи типа должны быть активны (`sales_active: true`), иначе `409 sales_closed`;
- мест не хватает — `409 not_enough_tickets` (резерв мест атомарный, при одновременной
  покупке последнего билета один запрос получит `409`).

Ответ всегда `201 Created`. Ключевые поля `Order`:

| Поле | Описание |
| --- | --- |
| `id`, `number` | числовой id и человекочитаемый номер вида `VR-000042` |
| `items` | позиции заказа: `ticket_type_id`, `name`, `quantity`, `price_kopecks` |
| `total_kopecks` | итоговая сумма в копейках |
| `status` | `pending`, `paid`, `canceled`, `expired`, `refunded` |
| `buyer_name`, `buyer_email`, `buyer_phone` | данные покупателя |
| `consent_at` | момент согласия (ISO 8601 UTC) |
| `payment_provider`, `payment_id` | провайдер (`mock` / `yookassa` / `null`) и id платежа |
| `confirmation_url` | ссылка на оплату для платного заказа; для бесплатного `null` |
| `paid_at` | время оплаты; у бесплатного заполнено сразу |
| `expires_at` | дедлайн оплаты платного заказа (`+15 минут`); затем заказ истекает |
| `tickets` | выпущенные билеты; у бесплатного — сразу, у платного — после оплаты |
| `guest_token` | **только в ответе на создание**: секрет гостевого доступа к заказу |

### 5.2. Бесплатный заказ (цена `0` копеек)

Если `total_kopecks == 0`, заказ сразу получает статус `paid`, а билеты выпускаются
моментально. Никакого редиректа на оплату нет: `confirmation_url: null`.

Ответ `201 Created` (пример):

```json
{
  "id": 42,
  "number": "VR-000042",
  "user_id": null,
  "event_id": 3,
  "items": [
    {
      "ticket_type_id": 5,
      "name": "Регистрация",
      "quantity": 1,
      "price_kopecks": 0
    }
  ],
  "total_kopecks": 0,
  "status": "paid",
  "buyer_name": "Иван Петров",
  "buyer_email": "ivan.petrov@example.com",
  "buyer_phone": "+7 921 100-10-01",
  "consent_at": "2026-12-16T09:15:00Z",
  "payment_provider": null,
  "payment_id": null,
  "confirmation_url": null,
  "paid_at": "2026-12-16T09:15:00Z",
  "expires_at": null,
  "reminder_sent_at": null,
  "created_at": "2026-12-16T09:15:00Z",
  "tickets": [
    {
      "id": 101,
      "order_id": 42,
      "event_id": 3,
      "ticket_type_id": 5,
      "code": "J2n9x7QpV4mK...",
      "holder_name": "Иван Петров",
      "status": "issued",
      "used_at": null,
      "event": {
        "id": 3,
        "slug": "kak-chitat-fotografiyu",
        "title": "Лекция «Как читать фотографию»",
        "type": "lecture",
        "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
        "date_start": "2026-12-22T17:00:00Z",
        "date_end": "2026-12-22T19:00:00Z",
        "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
        "address": "Калининград, ул. Литовский вал, 61"
      },
      "ticket_type": {
        "id": 5,
        "name": "Регистрация",
        "price_kopecks": 0
      }
    }
  ],
  "guest_token": "Qm1z...гостевой-секрет..."
}
```

Что делать дальше: сохранить `guest_token` (если пользователь не авторизован), показать
экран успеха и билеты (QR — см. раздел 6). Письмо с билетом и QR отправляется на
`buyer_email`; в локальной среде его можно посмотреть в MailHog.

### 5.3. Платный заказ и редирект на оплату

Если `total_kopecks > 0`, заказ создаётся в статусе `pending`, места резервируются на
15 минут, а в ответе появляются `payment_id` и `confirmation_url`.

Ответ `201 Created` (пример, провайдер `mock`):

```json
{
  "id": 43,
  "number": "VR-000043",
  "user_id": null,
  "event_id": 2,
  "items": [
    {
      "ticket_type_id": 3,
      "name": "Входной",
      "quantity": 2,
      "price_kopecks": 30000
    }
  ],
  "total_kopecks": 60000,
  "status": "pending",
  "buyer_name": "Иван Петров",
  "buyer_email": "ivan.petrov@example.com",
  "buyer_phone": "+7 921 100-10-01",
  "consent_at": "2026-12-16T09:20:00Z",
  "payment_provider": "mock",
  "payment_id": "mock-7f3c2a9e1b4d...",
  "confirmation_url": "http://localhost:8000/api/v1/payments/mock/mock-7f3c2a9e1b4d...",
  "paid_at": null,
  "expires_at": "2026-12-16T09:35:00Z",
  "reminder_sent_at": null,
  "created_at": "2026-12-16T09:20:00Z",
  "tickets": [],
  "guest_token": "Qm1z...гостевой-секрет..."
}
```

Пошаговый сценарий для фронтенда:

1. После `POST /orders` сохраните `id`, `guest_token` и `confirmation_url`.
   `guest_token` возвращается **только** в этом ответе — в `GET /orders/{id}` его уже
   не будет.
2. Перенаправьте браузер на `confirmation_url`:
   `window.location.href = order.confirmation_url;`.
3. **Mock-оплата (локально и на демо: `PAYMENT_PROVIDER=mock`).** Откроется простая
   HTML-страница backend с кнопками «Оплатить» и «Отклонить». Нажатие отправляет POST
   на ту же ссылку, backend проводит платёж тем же пайплайном, что и вебхук, и делает
   `302`-редирект на страницу результата фронтенда:
   `{FRONTEND_URL}/checkout/result?order_id=43&token={guest_token}`.
   Поэтому фронтенд должен иметь маршрут `/checkout/result`, который читает
   `order_id` и `token` из query-параметров.
4. **ЮKassa (`PAYMENT_PROVIDER=yookassa`).** `confirmation_url` ведёт на страницу
   оплаты ЮKassa; после оплаты пользователь возвращается на тот же
   `/checkout/result?order_id=...&token=...`, а статус заказа обновляет вебхук
   backend. Фронтенду не нужно обрабатывать платёжный колбэк — достаточно поллинга
   заказа.
5. На странице результата (и при желании периодически, например раз в 2 секунды)
   запрашивайте статус:

```http
GET /api/v1/orders/43?token=Qm1z...гостевой-секрет...
```

Для авторизованного владельца вместо `?token=` можно передать
`Authorization: Bearer <access_token>`.

Ответ `200 OK` после успешной оплаты:

```json
{
  "id": 43,
  "number": "VR-000043",
  "user_id": null,
  "event_id": 2,
  "items": [
    {
      "ticket_type_id": 3,
      "name": "Входной",
      "quantity": 2,
      "price_kopecks": 30000
    }
  ],
  "total_kopecks": 60000,
  "status": "paid",
  "buyer_name": "Иван Петров",
  "buyer_email": "ivan.petrov@example.com",
  "buyer_phone": "+7 921 100-10-01",
  "consent_at": "2026-12-16T09:20:00Z",
  "payment_provider": "mock",
  "payment_id": "mock-7f3c2a9e1b4d...",
  "confirmation_url": "http://localhost:8000/api/v1/payments/mock/mock-7f3c2a9e1b4d...",
  "paid_at": "2026-12-16T09:21:10Z",
  "expires_at": null,
  "reminder_sent_at": null,
  "created_at": "2026-12-16T09:20:00Z",
  "tickets": [
    {
      "id": 102,
      "order_id": 43,
      "event_id": 2,
      "ticket_type_id": 3,
      "code": "Lk8s2Pq...",
      "holder_name": "Иван Петров",
      "status": "issued",
      "used_at": null,
      "event": {
        "id": 2,
        "slug": "svet-i-cvet",
        "title": "Выставка живописи «Свет и цвет»",
        "type": "exhibition",
        "cover_url": "https://picsum.photos/seed/svet-i-cvet/1200/800",
        "date_start": "2026-12-20T10:00:00Z",
        "date_end": "2027-01-25T19:00:00Z",
        "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
        "address": "Калининград, ул. Литовский вал, 61"
      },
      "ticket_type": {
        "id": 3,
        "name": "Входной",
        "price_kopecks": 30000
      }
    },
    {
      "id": 103,
      "order_id": 43,
      "event_id": 2,
      "ticket_type_id": 3,
      "code": "Mn4t7Rw...",
      "holder_name": "Иван Петров",
      "status": "issued",
      "used_at": null,
      "event": {
        "id": 2,
        "slug": "svet-i-cvet",
        "title": "Выставка живописи «Свет и цвет»",
        "type": "exhibition",
        "cover_url": "https://picsum.photos/seed/svet-i-cvet/1200/800",
        "date_start": "2026-12-20T10:00:00Z",
        "date_end": "2027-01-25T19:00:00Z",
        "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
        "address": "Калининград, ул. Литовский вал, 61"
      },
      "ticket_type": {
        "id": 3,
        "name": "Входной",
        "price_kopecks": 30000
      }
    }
  ]
}
```

Возможные исходы на странице результата:

- `status: "paid"` — показать билеты и QR-коды;
- `status: "pending"` — оплата ещё обрабатывается, продолжать поллинг;
- `status: "canceled"` — пользователь отклонил платёж или отменил заказ;
- `status: "expired"` — 15 минут истекли, резерв мест снят; предложить оформить заново.

### 5.4. Отмена заказа и личный кабинет

- `POST /orders/{id}/cancel?token={guest_token}` (или с Bearer владельца) —
  отменяет `pending`-заказ и освобождает места; бесплатный оплаченный заказ можно
  отменить, пока событие не прошло и билеты не использованы. Платный оплаченный заказ
  отменяет только администратор через возврат — иначе `400 cancel_not_allowed`.
  Ответ — обновлённый `Order`.
- `GET /me/orders?page=1&page_size=20` (Bearer) — заказы текущего пользователя,
  пагинированная обёртка с `OrderOut`.
- `GET /me/tickets?scope=upcoming|past` (Bearer) — массив `TicketOut` без пагинации:
  предстоящие или прошедшие билеты. Отменённые билеты не показываются.

## 6. Билеты и QR-коды

### 6.1. Получение билета

- `GET /tickets/{ticket_id}` (Bearer) — билет; доступен владельцу заказа или
  администратору (`403` для чужого билета, `404` если не найден).
- `GET /public/tickets/{code}` — **без авторизации**, для публичной страницы
  `/t/{code}` из письма. Не содержит персональных данных покупателя.

Ответ `GET /public/tickets/{code}` (`200 OK`):

```json
{
  "code": "J2n9x7QpV4mK...",
  "holder_name": "Иван Петров",
  "status": "issued",
  "used_at": null,
  "event": {
    "id": 3,
    "slug": "kak-chitat-fotografiyu",
    "title": "Лекция «Как читать фотографию»",
    "type": "lecture",
    "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
    "date_start": "2026-12-22T17:00:00Z",
    "date_end": "2026-12-22T19:00:00Z",
    "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
    "address": "Калининград, ул. Литовский вал, 61"
  },
  "ticket_type": {
    "id": 5,
    "name": "Регистрация",
    "price_kopecks": 0
  }
}
```

### 6.2. Картинка QR: `GET /tickets/{ticket_id}/qr.png`

Эндпоинт требует `Authorization: Bearer <access_token>` (владелец билета или
администратор) и возвращает готовый PNG:

- `Content-Type: image/png`
- `Content-Disposition: inline; filename="ticket-101.png"`
- тело ответа — бинарный PNG (QR содержит строку `ticket.code`, именно её сканирует
  администратор на входе).

Так как нужен заголовок `Authorization`, обычный `<img src="...">` без токена не
подойдёт (получите `401`). Загружайте PNG через `fetch` и показывайте через
`URL.createObjectURL`:

```ts
async function loadTicketQr(ticketId: number, accessToken: string) {
  const response = await fetch(
    `${API_URL}/tickets/${ticketId}/qr.png`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!response.ok) throw new Error("Не удалось загрузить QR-код");

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  // Используйте objectUrl как src для <img>, затем вызовите
  // URL.revokeObjectURL(objectUrl) при размонтировании компонента.
  return objectUrl;
}
```

Доступ к чужому билету вернёт `403 forbidden`, несуществующий билет — `404 not_found`.
В письме с билетом QR-код уже встроен как PNG, а также есть ссылка на публичную
страницу `/t/{code}`.

Статусы билета (`ticket.status`): `issued` (действителен), `used` (уже использован,
есть `used_at`), `canceled` (отменён при возврате/отмене заказа).

## 7. Админка: проверка билета на входе (`POST /admin/check-in`)

Нужен Bearer-токен пользователя с `role: "admin"`. Без токена — `401`, с токеном
посетителя — `403`.

Тело запроса — код билета (строка из QR, `ticket.code`):

```http
POST /api/v1/admin/check-in
Authorization: Bearer <admin_access_token>
Content-Type: application/json

{ "code": "J2n9x7QpV4mK..." }
```

Во всех четырёх случаях сценария контроллер отвечает `200 OK` со своим `result` —
`401/403` означают только проблемы авторизации. Обрабатывайте `result`, а не HTTP-статус:

**Первый проход — билет действителен (`ok`):**

```json
{
  "result": "ok",
  "ticket": {
    "id": 101,
    "order_id": 42,
    "event_id": 3,
    "ticket_type_id": 5,
    "code": "J2n9x7QpV4mK...",
    "holder_name": "Иван Петров",
    "status": "used",
    "used_at": "2026-12-22T16:55:00Z",
    "event": {
      "id": 3,
      "slug": "kak-chitat-fotografiyu",
      "title": "Лекция «Как читать фотографию»",
      "type": "lecture",
      "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
      "date_start": "2026-12-22T17:00:00Z",
      "date_end": "2026-12-22T19:00:00Z",
      "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
      "address": "Калининград, ул. Литовский вал, 61"
    },
    "ticket_type": { "id": 5, "name": "Регистрация", "price_kopecks": 0 }
  },
  "event": {
    "id": 3,
    "slug": "kak-chitat-fotografiyu",
    "title": "Лекция «Как читать фотографию»",
    "type": "lecture",
    "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
    "date_start": "2026-12-22T17:00:00Z",
    "date_end": "2026-12-22T19:00:00Z",
    "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
    "address": "Калининград, ул. Литовский вал, 61"
  }
}
```

**Повторное сканирование (`already_used`)** — `ticket.status: "used"` и заполненный
`used_at`:

```json
{
  "result": "already_used",
  "ticket": {
    "id": 101,
    "order_id": 42,
    "event_id": 3,
    "ticket_type_id": 5,
    "code": "J2n9x7QpV4mK...",
    "holder_name": "Иван Петров",
    "status": "used",
    "used_at": "2026-12-22T16:55:00Z",
    "event": {
      "id": 3,
      "slug": "kak-chitat-fotografiyu",
      "title": "Лекция «Как читать фотографию»",
      "type": "lecture",
      "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
      "date_start": "2026-12-22T17:00:00Z",
      "date_end": "2026-12-22T19:00:00Z",
      "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
      "address": "Калининград, ул. Литовский вал, 61"
    },
    "ticket_type": { "id": 5, "name": "Регистрация", "price_kopecks": 0 }
  },
  "event": {
    "id": 3,
    "slug": "kak-chitat-fotografiyu",
    "title": "Лекция «Как читать фотографию»",
    "type": "lecture",
    "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
    "date_start": "2026-12-22T17:00:00Z",
    "date_end": "2026-12-22T19:00:00Z",
    "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
    "address": "Калининград, ул. Литовский вал, 61"
  }
}
```

**Код не найден (`invalid`):**

```json
{ "result": "invalid", "ticket": null, "event": null }
```

**Билет отменён (`canceled`)** — возвращаются `ticket` со статусом `canceled` и
`event`:

```json
{
  "result": "canceled",
  "ticket": {
    "id": 104,
    "order_id": 44,
    "event_id": 3,
    "ticket_type_id": 5,
    "code": "ОтменённыйКод...",
    "holder_name": "Иван Петров",
    "status": "canceled",
    "used_at": null,
    "event": {
      "id": 3,
      "slug": "kak-chitat-fotografiyu",
      "title": "Лекция «Как читать фотографию»",
      "type": "lecture",
      "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
      "date_start": "2026-12-22T17:00:00Z",
      "date_end": "2026-12-22T19:00:00Z",
      "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
      "address": "Калининград, ул. Литовский вал, 61"
    },
    "ticket_type": { "id": 5, "name": "Регистрация", "price_kopecks": 0 }
  },
  "event": {
    "id": 3,
    "slug": "kak-chitat-fotografiyu",
    "title": "Лекция «Как читать фотографию»",
    "type": "lecture",
    "cover_url": "https://picsum.photos/seed/kak-chitat-fotografiyu/1200/800",
    "date_start": "2026-12-22T17:00:00Z",
    "date_end": "2026-12-22T19:00:00Z",
    "venue": "Арт-пространство «Ворота» (Закхаймские ворота)",
    "address": "Калининград, ул. Литовский вал, 61"
  }
}
```

Рекомендация для интерфейса сканера: показывать крупный цветной статус (`ok` —
зелёный, `already_used` — жёлтый, `canceled`/`invalid` — красный), имя владельца,
название события, время `used_at` и тип билета. Удобно отправлять код сразу после
сканирования QR (или ввода вручную) и не позволять повторную отправку до ответа.

## 8. Аналитика для админки

`GET /admin/analytics/overview` (Bearer администратора).

Query-параметры (именно с такими именами):

- `from` — начало периода, ISO 8601, включительно;
- `to` — конец периода, ISO 8601, включительно.

По умолчанию период — **последние 30 дней** до текущего момента. Если `from > to` —
`400 bad_request`.

```http
GET /api/v1/admin/analytics/overview?from=2026-11-16T00:00:00Z&to=2026-12-16T23:59:59Z
Authorization: Bearer <admin_access_token>
```

Ответ `200 OK`:

```json
{
  "revenue_kopecks": 140000,
  "orders_created": 12,
  "orders_paid": 8,
  "tickets_sold": 2,
  "registrations": 7,
  "checkins": 3,
  "conversion": 0.6666666666666666,
  "sales_by_day": [
    { "date": "2026-12-10", "revenue_kopecks": 40000, "tickets": 1 },
    { "date": "2026-12-12", "revenue_kopecks": 100000, "tickets": 2 }
  ],
  "top_events": [
    {
      "event_id": 5,
      "title": "Концерт «Музыкальная гостиная»",
      "tickets": 2,
      "revenue_kopecks": 100000
    },
    {
      "event_id": 2,
      "title": "Выставка живописи «Свет и цвет»",
      "tickets": 1,
      "revenue_kopecks": 40000
    }
  ]
}
```

Расшифровка метрик:

- `revenue_kopecks` — сумма оплаченных заказов за период (в копейках; бесплатные дают 0);
- `orders_created` — сколько заказов создано за период;
- `orders_paid` — сколько заказов оплачено за период (учитывается `paid_at` в периоде);
- `tickets_sold` — количество **платных** билетов в оплаченных заказах (не отменённых);
- `registrations` — количество **бесплатных** билетов/регистраций в оплаченных заказах;
- `checkins` — количество билетов, использованных на входе (`status: "used"`) за период;
- `conversion` — `orders_paid / orders_created` (дробное число от 0 до 1, `0.0` если
  заказов не было); для процентов умножьте на 100;
- `sales_by_day` — разбивка по дням (строки `YYYY-MM-DD`), отсортированная по дате;
  `tickets` — число билетов (платных и бесплатных) в оплаченных заказах за день;
- `top_events` — до 5 событий с наибольшей выручкой за период.

## 9. Загрузка медиафайлов

Все эндпоинты медиа требуют Bearer администратора.

### 9.1. Загрузить изображение

`POST /admin/media` с типом `multipart/form-data`:

- `file` — обязательный файл изображения: **JPEG, PNG или WebP**, не больше **10 МБ**;
- `alt` — необязательная строка (alt-текст, обрезается до 500 символов).

```ts
const form = new FormData();
form.append("file", fileInput.files[0]);
form.append("alt", "Афиша выставки «Свет и цвет»");

const response = await fetch(`${API_URL}/admin/media`, {
  method: "POST",
  headers: { Authorization: `Bearer ${adminAccessToken}` },
  // ВАЖНО: не задавайте Content-Type вручную — браузер сам добавит boundary
  body: form,
});
const media = await response.json();
```

Ответ `201 Created`:

```json
{
  "id": 12,
  "url": "/media/a1b2c3d4e5f60718293a4b5c6d7e8f90.jpg",
  "alt": "Афиша выставки «Свет и цвет»",
  "created_at": "2026-12-16T09:30:00Z"
}
```

- `url` — относительный путь. Для отображения добавьте origin backend:
  `http://94.232.42.161:8000/media/...` (демо) или `http://localhost:8000/media/...`
  (локально). Файл раздаётся статикой `GET /media/{файл}` **без авторизации**.
- Чтобы поставить картинку обложкой события, передайте этот `url` в поле `cover_url`
  при `POST /admin/events` или `PATCH /admin/events/{id}`:

```json
{ "cover_url": "/media/a1b2c3d4e5f60718293a4b5c6d7e8f90.jpg" }
```

Ошибки загрузки (`400`, единый формат ошибок):

```json
{ "error": { "code": "unsupported_media_type", "message": "Допустимы только изображения JPEG, PNG или WebP" } }
```

```json
{ "error": { "code": "file_too_large", "message": "Файл не должен превышать 10 МБ" } }
```

```json
{ "error": { "code": "empty_file", "message": "Файл пустой" } }
```

### 9.2. Список и удаление медиа

- `GET /admin/media` — массив `MediaOut` (все загруженные файлы, новые сверху):
  `[{"id": 12, "url": "/media/...", "alt": "...", "created_at": "..."}]`.
- `DELETE /admin/media/{media_id}` — удалить файл (статус `204 No Content`, тело
  пустое). Если файла нет — `404 not_found`.
- Также поддерживается `DELETE /admin/media?id={media_id}` (то же самое через
  query-параметр).

## 10. Краткая шпаргалка по эндпоинтам

| Метод и путь | Доступ | Назначение |
| --- | --- | --- |
| `POST /auth/register`, `POST /auth/login` | публично | регистрация / вход, выдача JWT-пары |
| `POST /auth/refresh` | по refresh-токену в теле | новая пара токенов |
| `GET /me`, `PATCH /me` | Bearer | профиль и настройки уведомлений |
| `POST /me/password`, `/auth/password/*` | Bearer / публично | смена, сброс и восстановление пароля |
| `GET /events`, `GET /events/{slug}` | публично | афиша и детальная страница события |
| `GET /pages/{slug}` | публично | CMS-страницы (`about`, `faq`, …) |
| `POST /orders` | публично / Bearer опционально | создание бесплатного или платного заказа |
| `GET /orders/{id}?token=…` | владелец или `?token=` | статус заказа (поллинг после оплаты) |
| `POST /orders/{id}/cancel?token=…` | владелец или `?token=` | отмена заказа |
| `GET /me/orders`, `GET /me/tickets` | Bearer | заказы и билеты пользователя |
| `GET /tickets/{id}`, `GET /tickets/{id}/qr.png` | Bearer (владелец/админ) | билет и его QR-картинка |
| `GET /public/tickets/{code}` | публично | данные билета для страницы `/t/{code}` |
| `GET/POST /admin/events`, `GET/PATCH /admin/events/{id}` | админ | CMS событий |
| `POST /admin/events/{id}/publish`, `/unpublish`, `DELETE /admin/events/{id}` | админ | публикация/снятие/архивация |
| `POST /admin/events/{id}/ticket-types`, `PATCH/DELETE /admin/ticket-types/{id}` | админ | типы билетов, цены, лимиты |
| `GET /admin/orders`, `GET /admin/orders/{id}`, `POST /admin/orders/{id}/refund` | админ | заказы и возвраты |
| `POST /admin/check-in` | админ | проверка билета на входе |
| `GET /admin/analytics/overview` | админ | аналитика за период |
| `GET/POST/PATCH/DELETE /admin/pages…` | админ | управление CMS-страницами |
| `GET/POST/DELETE /admin/media…` | админ | медиатека |
| `GET /admin/notifications` | админ | журнал отправленных уведомлений |
| `GET/POST /payments/mock/{payment_id}` | публично (при `PAYMENT_PROVIDER=mock`) | тестовая страница оплаты |
| `POST /payments/webhook/yookassa` | публично | вебхук ЮKassa (вызывает платёжный провайдер) |

Полные схемы запросов и ответов, а также возможность отправить реальный запрос к
демо-базе всегда доступны в Swagger UI: http://94.232.42.161:8000/docs.
