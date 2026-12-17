"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  // ============================================================
  // TYPES
  // ============================================================
  const TYPES = {
    exhibition: "Выставка",
    lecture: "Лекция",
    masterclass: "Мастер-класс",
    concert: "Концерт",
    theatre: "Спектакль",
    tour: "Экскурсия",
    other: "Другое"
  };

  // ============================================================
  // HELPERS
  // ============================================================
  const app = document.querySelector("#app");
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  const money = (n) => {
    if (n == null) return "Цена уточняется";
    if (n === 0) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(n / 100);
  };

  const date = (v) => v ? new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
  }).format(new Date(v)) : "Дата уточняется";

  const image = (v) => !v ? "" : (/^https?:\/\//i.test(v) ? v : ORIGIN + v);
  const list = (d) => Array.isArray(d) ? d : (d && Array.isArray(d.items) ? d.items : []);

  // ============================================================
  // AUTH STORAGE
  // ============================================================
  const getAccess = () => localStorage.getItem("access_token");
  const getRefresh = () => localStorage.getItem("refresh_token");
  const setTokens = (a, r) => {
    if (a) localStorage.setItem("access_token", a);
    if (r) localStorage.setItem("refresh_token", r);
  };
  const clearTokens = () => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
  };

  // ============================================================
  // TOAST
  // ============================================================
  let toastTimer = null;
  function toast(message, kind = "") {
    const el = $("#toast");
    if (!el) return;
    clearTimeout(toastTimer);
    el.textContent = message;
    el.className = "toast on" + (kind ? " " + kind : "");
    toastTimer = setTimeout(() => el.classList.remove("on"), 3200);
  }

  // ============================================================
  // POLLING + QR CLEANUP
  // ============================================================
  let pollTimer = null;
  let qrUrls = [];
  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }
  function cleanupQrUrls() {
    qrUrls.forEach(u => URL.revokeObjectURL(u));
    qrUrls = [];
  }

  // ============================================================
  // API
  // ============================================================
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    if (access) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    if (res.status === 401 && !path.startsWith("/auth/") && getRefresh()) {
      const rr = await fetch(API + "/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: getRefresh() })
      });
      if (rr.ok) {
        const pair = await rr.json();
        setTokens(pair.access_token, pair.refresh_token);
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } else {
        clearTokens();
      }
    }

    if (!res.ok) {
      let data = {};
      try { data = await res.json(); } catch {}
      let message = data?.error?.message
        || (typeof data?.detail === "string" ? data.detail : null)
        || `Ошибка API: ${res.status}`;
      const details = data?.error?.details;
      if (Array.isArray(details) && details.length) {
        const extra = details
          .map(d => d.field ? `${d.field}: ${d.message}` : d.message)
          .join("; ");
        message = `${message} (${extra})`;
      }
      const err = new Error(message);
      err.status = res.status;
      err.code = data?.error?.code;
      throw err;
    }

    if (res.status === 204) return null;
    const ct = res.headers.get("content-type") || "";
    return ct.includes("application/json") ? res.json() : res;
  }

  async function currentUser() {
    try {
      return await api("/me");
    } catch (e) {
      if (e.status === 401) throw new Error("Требуется вход в систему.");
      throw e;
    }
  }

  function logout(redirect = true) {
    clearTokens();
    if (redirect) location.hash = "#/me";
  }

  // ============================================================
  // UI BLOCKS
  // ============================================================
  function note(text, kind = "") {
    const cls = kind === "success" ? "ok" : kind === "error" ? "err" : "";
    return `<div class="alert ${cls}" role="${kind === "error" ? "alert" : "status"}">${esc(text)}</div>`;
  }

  function heading(title, sub = "") {
    return `<div class="sec"><div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div></div>`;
  }

  function btn(href, label, cls = "") {
    return `<a class="btn ${cls}" href="${href}">${esc(label)}</a>`;
  }

  function tableWrap(inner) {
    return `<div class="table-wrap">${inner}</div>`;
  }

  // ============================================================
  // CARDS
  // ============================================================
  const OFFICIAL_POSTERS = [
    { match: /красный фонарь/i, url: "https://vorotagallery.ru/wp-content/uploads/2026/11/1280%D1%85771_%D0%BA%D1%80%D0%B0%D1%81%D0%BD%D1%8B%D0%B9-%D1%84%D0%BE%D0%BD%D0%B0%D1%80%D1%8C3.jpg" },
    { match: /свет и цвет/i, url: "https://vorotagallery.ru/wp-content/uploads/2025/10/light-color-anons-700x367.png" },
    { match: /там, за туманами/i, url: "https://vorotagallery.ru/wp-content/uploads/2025/08/fogs-anons-700x367.jpg" }
  ];
  function officialPoster(e) { return OFFICIAL_POSTERS.find(p => p.match.test(e.title || ""))?.url || ""; }

  function eventCard(e) {
    const poster = officialPoster(e) || (e.cover_url ? image(e.cover_url) : "");
    const cover = poster
      ? `<img loading="lazy" src="${esc(poster)}" alt="Афиша: ${esc(e.title)}">`
      : `<div class="poster-placeholder">Афиша скоро появится</div>`;
    const price = e.is_free ? "Бесплатно" : money(e.min_price_kopecks);
    return `
      <article class="card">
        <a class="ph" href="#/event/${encodeURIComponent(e.slug)}" aria-label="${esc(e.title)}">
          ${cover}
          <span class="tag">${esc(TYPES[e.type] || "Событие")}</span>
        </a>
        <div class="body">
          <div class="kick">${esc(date(e.date_start))}</div>
          <h3><a href="#/event/${encodeURIComponent(e.slug)}">${esc(e.title)}</a></h3>
          <div class="date">${esc(e.venue || "Арт-пространство «Ворота»")}</div>
          <div class="row">
            <span class="price">${price}</span>
            <a class="link" href="#/event/${encodeURIComponent(e.slug)}">Подробнее →</a>
          </div>
        </div>
      </article>`;
  }

  function ticketCard(t, opts = {}) {
    const tEvent = t.event || {};
    const tType = t.ticket_type || {};
    const qrBlock = opts.showQr && t.id && getAccess()
      ? `<button type="button" class="btn small outline" data-qr="${t.id}">Показать QR</button><div id="qr-${t.id}"></div>`
      : "";
    const publicLink = t.code
      ? `<p><a class="link" href="#/t/${encodeURIComponent(t.code)}">Публичная страница билета</a></p>`
      : "";
    return `
      <div class="ticket" style="margin:16px 0">
        <div class="kick">Электронный билет</div>
        <h3>${esc(tEvent.title || "Ворота")}</h3>
        <p>${esc(t.holder_name || "")}${tType.name ? ` · ${esc(tType.name)}` : ""}</p>
        <p>${esc(date(tEvent.date_start))}</p>
        ${t.code ? `<p>Код: <b>${esc(t.code)}</b></p>` : ""}
        <p>Статус: ${esc(t.status || "—")}</p>
        ${qrBlock}
        ${publicLink}
      </div>`;
  }

  // ============================================================
  // EVENTS
  // ============================================================
  async function events(params = {}) {
    const raw = { page: "1", page_size: "60", sort: "date_asc", ...params };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) {
      if (v !== "" && v !== null && v !== undefined) q.set(k, String(v));
    }
    return list(await api("/events?" + q.toString()));
  }

  // ============================================================
  // HERO
  // ============================================================
  function hero() {
    return `
      <section class="hero">
        <div class="bg" style="background-image:url('https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg')"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/visit", "Как нас найти", "woutline")}
          </div>
        </div>
      </section>
      <div class="marquee"><div class="track">ИСКУССТВО <b>✳</b> ГОРОД <b>✳</b> ВСТРЕЧИ <b>✳</b> ВЫСТАВКИ <b>✳</b></div></div>`;
  }

  // ============================================================
  // HOME
  // ============================================================
  async function home() {
    app.innerHTML = hero() + heading("Ближайшие события", "Выставки, лекции и встречи — выберите, что посетить.")
      + `<div class="home-tools">
          <input id="home-search" class="search" placeholder="Найти событие" aria-label="Поиск по событиям">
          <select id="home-type" class="search" aria-label="Тип события">
            <option value="">Все разделы</option>
            ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}
          </select>
        </div>
        <div id="home-events" class="grid" style="margin-top:24px"><p class="note">Загружаем афишу…</p></div>`;
    try {
      const fetched = await events();
      const now = Date.now();
      const all = fetched.filter(e => {
        const end = e.date_end ? new Date(e.date_end).getTime() : (e.date_start ? new Date(e.date_start).getTime() : 0);
        return !end || end >= now;
      });
      const draw = () => {
        const q = ($("#home-search")?.value || "").trim().toLocaleLowerCase("ru");
        const type = $("#home-type")?.value || "";
        const filtered = all.filter(e =>
          (!type || e.type === type) &&
          (!q || [e.title, e.subtitle, e.venue].some(v => String(v || "").toLocaleLowerCase("ru").includes(q)))
        );
        const el = $("#home-events");
        if (el) el.innerHTML = filtered.length
          ? filtered.slice(0, 6).map(eventCard).join("")
          : `<p class="note">По вашему запросу ничего не найдено.</p>`;
      };
      $("#home-search")?.addEventListener("input", draw);
      $("#home-type")?.addEventListener("change", draw);
      draw();
    } catch (e) {
      const el = $("#home-events");
      if (el) el.innerHTML = note("Не удалось загрузить события. " + e.message, "error");
    }
  }

  // ============================================================
  // AFISHA
  // ============================================================
  let afishaState = { q: "", type: "", price: "", sort: "date_asc" };

  async function afisha() {
    const typeButtons = '<button type="button" class="on" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) => `<button type="button" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша", "Выберите событие и оформите билет онлайн.")
      + `<div class="tabs">${typeButtons}</div>`
      + `<div class="home-tools" style="margin:0 0 8px">
          <input id="q" class="search" placeholder="Поиск по названию" value="${esc(afishaState.q)}" aria-label="Поиск по названию">
          <select id="price" class="search" aria-label="Цена">
            <option value="">Любая цена</option>
            <option value="free">Бесплатно</option>
            <option value="paid">Платные</option>
          </select>
          <select id="sort" class="search" aria-label="Сортировка">
            <option value="date_asc">Сначала ближайшие</option>
            <option value="date_desc">Сначала поздние</option>
            <option value="price_asc">По цене</option>
          </select>
        </div>
        <div id="event-list" class="grid" style="margin-top:24px"><p class="note">Загрузка…</p></div>`;

    $("#price").value = afishaState.price;
    $("#sort").value = afishaState.sort;

    let timer;
    const load = async () => {
      const el = $("#event-list");
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        el.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        el.innerHTML = note(e.message, "error");
      }
    };

    $("#q").oninput = (e) => {
      afishaState.q = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    $("#price").onchange = (e) => { afishaState.price = e.target.value; load(); };
    $("#sort").onchange = (e) => { afishaState.sort = e.target.value; load(); };
    $$("[data-type]").forEach(b => b.onclick = () => {
      afishaState.type = b.dataset.type;
      $$("[data-type]").forEach(x => x.classList.toggle("on", x === b));
      load();
    });

    await load();
  }

  // ============================================================
  // EVENT PAGE
  // ============================================================
  function orderForm(e) {
    const all = e.ticket_types || [];
    const active = all.filter(t => t.sales_active !== false);

    if (!all.length) return note("Вход свободный — регистрация и покупка билетов не требуются.");
    if (!active.length) return note("Продажи билетов временно закрыты.");

    const rows = active.map(t => `
      <div class="tt">
        <div>
          <div class="n">${esc(t.name)}</div>
          <div class="m">${money(t.price_kopecks)} · осталось ${t.quantity_left == null ? "∞" : t.quantity_left}</div>
        </div>
        <input style="width:96px" type="number" min="0"
          max="${Math.min(t.per_order_limit || 10, t.quantity_left == null ? 99 : t.quantity_left)}"
          value="0" data-ticket="${t.id}" aria-label="Количество: ${esc(t.name)}">
      </div>`).join("");

    const form = `
      <form id="order-form" class="stack">
        <input type="hidden" name="event_id" value="${e.id}">
        ${rows}
        <div><label>Имя</label><input name="name" required autocomplete="name"></div>
        <div><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div>
        <div><label>Телефон</label><input name="phone" type="tel" autocomplete="tel"></div>
        <label class="check"><input type="checkbox" name="consent" required>Согласен(на) на обработку персональных данных.</label>
        <button class="btn">Оформить заказ</button>
        <div id="order-error" class="note" aria-live="polite"></div>
      </form>`;

    return active.length > 3
      ? `<details><summary>Билеты и регистрация</summary>${form}</details>`
      : `<h2>Билеты и регистрация</h2>${form}`;
  }

  async function eventPage(slug) {
    try {
      const e = await api("/events/" + encodeURIComponent(slug));
      const gallery = (e.gallery_urls || [])
        .map(u => `<img loading="lazy" style="margin-top:14px" src="${esc(image(u))}" alt="">`).join("");
      const links = (e.external_links || []);
      const linksBlock = links.length
        ? (links.length > 2
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p><a class="link" target="_blank" rel="noopener" href="${esc(l.url)}">${esc(l.platform)} ↗</a></p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p><a class="link" target="_blank" rel="noopener" href="${esc(l.url)}">${esc(l.platform)} ↗</a></p>`).join("")}`)
        : "";

      app.innerHTML = `
        <div class="crumb"><a href="#/">Главная</a> / <a href="#/afisha">Афиша</a></div>
        <div class="split">
          <div>
            ${e.cover_url ? `<img src="${esc(image(e.cover_url))}" alt="${esc(e.title)}" style="border-radius:2px">` : ""}
            ${gallery}
          </div>
          <div class="page">
            <div class="kick">${esc(TYPES[e.type] || "Событие")}</div>
            <h1>${esc(e.title)}</h1>
            ${e.subtitle ? `<p>${esc(e.subtitle)}</p>` : ""}
            <div class="info">
              <div class="r"><b>Дата</b><span>${esc(date(e.date_start))}${e.date_end ? " — " + esc(date(e.date_end)) : ""}</span></div>
              <div class="r"><b>Место</b><span>${esc(e.venue || "Ворота")}</span></div>
              <div class="r"><b>Адрес</b><span>${esc(e.address || "Калининград, Литовский вал, 61")}</span></div>
              <div class="r"><b>Возраст</b><span>${esc(e.age_limit || "—")}</span></div>
            </div>
            <div class="desc">${e.description_html || ""}</div>
            ${linksBlock}
            ${orderForm(e)}
          </div>
        </div>`;
    } catch (e) {
      app.innerHTML = heading("Событие не найдено") + note(e.message, "error");
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id) {
    try {
      const headers = { Authorization: "Bearer " + getAccess() };
      const res = await fetch(API + "/tickets/" + id + "/qr.png", { headers });
      if (!res.ok) throw new Error("Не удалось загрузить QR-код");
      const url = URL.createObjectURL(await res.blob());
      qrUrls.push(url);
      const el = $("#qr-" + id);
      if (el) el.innerHTML = `<img style="width:190px;height:190px;margin:12px auto" alt="QR билета" src="${url}">`;
    } catch (e) {
      toast(e.message, "err");
    }
  }

  // ============================================================
  // AUTH PAGE
  // ============================================================
  async function authPage(message = "", mode = "login") {
    app.innerHTML = heading("Личный кабинет") + `
      <div style="max-width:480px;margin:0 auto">
        <form id="login-form" class="stack" ${mode !== "login" ? "hidden" : ""}>
          <h3>Вход</h3>
          <div>
            <label>E-mail</label>
            <input name="email" type="email" autocomplete="email" required>
          </div>
          <div>
            <label>Пароль</label>
            <input name="password" type="password" autocomplete="current-password" required>
          </div>
          <div class="auth-links">
            <button type="button" data-auth-mode="register">Регистрация</button>
            <button type="button" data-auth-mode="forgot">Забыл пароль</button>
          </div>
          <button class="btn">Войти</button>
        </form>

        <form id="register-form" class="stack" ${mode !== "register" ? "hidden" : ""}>
          <h3>Регистрация</h3>
          <div>
            <label>Имя</label>
            <input name="name" required autocomplete="name">
          </div>
          <div>
            <label>E-mail</label>
            <input name="email" type="email" required autocomplete="email">
          </div>
          <div>
            <label>Пароль (от 8 символов)</label>
            <input name="password" type="password" minlength="8" required autocomplete="new-password">
          </div>
          <button type="button" class="auth-back" data-auth-mode="login">← Вернуться ко входу</button>
          <button class="btn">Зарегистрироваться</button>
        </form>

        <form id="forgot-form" class="stack" ${mode !== "forgot" ? "hidden" : ""}>
          <h3>Восстановление пароля</h3>
          <div>
            <label>E-mail</label>
            <input name="email" type="email" required autocomplete="email">
          </div>
          <button type="button" class="auth-back" data-auth-mode="login">← Вернуться ко входу</button>
          <button class="btn">Отправить ссылку</button>
        </form>

        <div id="auth-error" class="note" aria-live="polite" style="margin-top:16px">${message ? note(message, "error") : ""}</div>
      </div>`;
  }

  // ============================================================
  // PROFILE
  // ============================================================
  async function mePage() {
    if (!getAccess()) { await authPage(); return; }
    try {
      const [u, od, up, pa] = await Promise.all([
        api("/me"),
        api("/me/orders?page=1&page_size=50"),
        api("/me/tickets?scope=upcoming"),
        api("/me/tickets?scope=past"),
      ]);
      const orders = list(od);
      const tickets = list(up);
      const past = list(pa);

      const telegramBlock = u.telegram_chat_id
        ? `<p class="note">Telegram привязан${u.notify_telegram ? " · уведомления включены" : " · уведомления выключены"}.</p>`
        : `<p class="note">Telegram не привязан. <button type="button" class="link" id="telegram-link">Привязать</button></p>`;

      app.innerHTML = heading("Личный кабинет", "Здравствуйте, " + (u.name || u.email))
        + `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px">
             <button type="button" class="btn outline small" id="logout">Выйти</button>
           </div>`
        + `<div class="split" style="margin-top:24px">
            <div>
              <form id="profile-form" class="stack">
                <h3>Профиль</h3>
                <div><label>Имя</label><input name="name" value="${esc(u.name)}" required autocomplete="name"></div>
                <div><label>Телефон</label><input name="phone" value="${esc(u.phone || "")}" autocomplete="tel"></div>
                <label class="check"><input type="checkbox" name="notify_email" ${u.notify_email ? "checked" : ""}>Уведомления по e-mail</label>
                <label class="check"><input type="checkbox" name="notify_telegram" ${u.notify_telegram ? "checked" : ""}>Уведомления Telegram</label>
                <button class="btn">Сохранить</button>
              </form>
              <div style="margin-top:14px">${telegramBlock}</div>
              <div id="profile-message" aria-live="polite"></div>
            </div>
            <div>
              <h3 style="font-size:18px;margin-bottom:12px">Предстоящие билеты</h3>
              ${tickets.length ? tickets.map(t => ticketCard(t, { showQr: true })).join("") : `<p class="note">Пока нет билетов.</p>`}
            </div>
          </div>
          <details style="margin-top:24px">
            <summary>Прошедшие билеты (${past.length})</summary>
            ${past.length ? past.map(t => ticketCard(t, { showQr: true })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
          </details>
          <details>
            <summary>Заказы (${orders.length})</summary>
            ${orders.length ? tableWrap(`
              <table>
                <thead><tr><th>Номер</th><th>Дата</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>
                <tbody>
                  ${orders.map(o => `
                    <tr>
                      <td>${esc(o.number || o.id)}</td>
                      <td>${esc(date(o.created_at))}</td>
                      <td>${money(o.total_kopecks)}</td>
                      <td>${esc(o.status)}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
      [...tickets, ...past].forEach(t => { if (t.id) showQr(t.id); });
    } catch (e) {
      logout(false);
      await authPage(e.message);
    }
  }

  // ============================================================
  // ORDER PAGE
  // ============================================================
  async function orderPage(id, queryToken) {
    try {
      const o = await api("/orders/" + id + (queryToken ? "?token=" + encodeURIComponent(queryToken) : ""));
      app.innerHTML = heading("Заказ " + (o.number || o.id))
        + note("Статус: " + o.status)
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks)}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}">Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    app.innerHTML = heading("Проверяем оплату", "Пожалуйста, не закрывайте страницу.")
      + `<div id="payment-status" aria-live="polite">${note("Получаем статус заказа…")}</div>`;
    let attempts = 0;
    const check = async () => {
      try {
        const url = "/orders/" + id + (guest ? "?token=" + encodeURIComponent(guest) : "");
        const o = await api(url);
        const el = $("#payment-status");
        if (!el) return;
        if (o.status === "paid") {
          el.innerHTML = note("Оплата подтверждена. Билеты выпущены.", "success")
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + o.status, "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) pollTimer = setTimeout(check, 2500);
        else el.innerHTML += note("Проверка приостановлена. Откройте заказ позже.");
      } catch (e) {
        const el = $("#payment-status");
        if (el) el.innerHTML = note(e.message, "error");
        stopPolling();
      }
    };
    await check();
  }

  // ============================================================
  // PASSWORD RESET
  // ============================================================
  function resetPasswordPage(resetToken) {
    app.innerHTML = heading("Новый пароль", "Введите новый пароль из письма со ссылкой для сброса.")
      + (resetToken
        ? `<form id="reset-form" class="stack">
            <input type="hidden" name="token" value="${esc(resetToken)}">
            <div><label>Новый пароль</label><input name="new_password" type="password" minlength="8" required autocomplete="new-password"></div>
            <button class="btn">Сохранить пароль</button>
          </form>
          <div id="reset-message" aria-live="polite"></div>`
        : note("В ссылке отсутствует токен сброса.", "error"));
  }

  // ============================================================
  // PUBLIC TICKET
  // ============================================================
  async function publicTicket(code) {
    try {
      const t = await api("/public/tickets/" + encodeURIComponent(code));
      app.innerHTML = heading("Электронный билет") + ticketCard(t);
    } catch (e) {
      app.innerHTML = heading("Билет не найден") + note(e.message, "error");
    }
  }

  // ============================================================
  // CMS PAGES
  // ============================================================
  async function cms(slug, title) {
    try {
      const p = await api("/pages/" + encodeURIComponent(slug));
      app.innerHTML = heading(p.title || title) + `<article class="page">${p.content_html || ""}</article>`;
    } catch (e) {
      app.innerHTML = heading(title) + note(e.message, "error");
    }
  }

  // ============================================================
  // ABOUT
  // ============================================================
  function aboutPage() {
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    app.innerHTML = heading("О нас", "Арт-пространство в исторических Закхаймских воротах.") + `<article class="page about-page">
      <p>«Ворота» — арт-пространство в Калининграде, в исторических Закхаймских воротах. Здесь проходят выставки, лекции, мастер-классы и встречи.</p>
      <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
        <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
        <span>Открыть карту и построить маршрут ↗</span>
      </a>
      <h2>История Закхаймских ворот</h2>

      <details open>
        <summary>Ранняя история</summary>
        <p>Закхаймские ворота на нынешнем месте появились в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах вместо прежних деревянных ворот возвели каменное сооружение в его нынешнем архитектурном облике. До 1920-х годов ворота оставались частью оборонительного вала; позднее вал и часть укреплений разобрали, рядом появилась жилая застройка. Во время боёв 1945 года была утрачена черепичная кровля и некоторые декоративные элементы фасада.</p>
      </details>

      <details>
        <summary>Наше время</summary>
        <p>В советский и ранний постсоветский периоды здание использовали нерегулярно: здесь размещались склад, магазин стройматериалов, гараж и спортзал. В 2006 году частично отреставрировали фасад и кровлю, а в 2007 году Закхаймские ворота поставили на государственный учёт как объект культурного наследия федерального значения. До 2013 года здание практически пустовало.</p>
      </details>

      <details>
        <summary>Создание арт-пространства</summary>
        <p>В 2012 году Союз фотохудожников Калининграда начал общественную ревитализацию здания. Весной 2013 года арт-пространство «Ворота» открылось для горожан. В 2014 году рядом был устроен сад, а к середине 2015 года благодаря инициативе калининградцев преобразились внутренние помещения: появились окна, входная арка, отремонтированные полы и зона кафе.</p>
      </details>

      <details>
        <summary>Ворота без Юры</summary>
        <p>Летом 2015 года проект пережил тяжёлую утрату — погибли Юрий Селивёрстов и Алексей Щагин, стоявшие у истоков пространства. Дальнейшую работу поддержало сообщество, сформировавшееся вокруг «Ворот». Независимые кураторы и Союз фотохудожников продолжали культурную программу и искали способы сохранить площадку.</p>
      </details>

      <details>
        <summary>Перезагрузка после временного закрытия</summary>
        <p>В 2017 году из-за резкого роста арендной платы и накопившихся разногласий возник кризис: 5 июня арендодатель сменил замки, и организация с горожанами временно потеряли доступ в пространство. За месяц при помощи краудфандинга и частных пожертвований удалось погасить задолженность. В ситуацию включились жители города, культурные организации и региональные власти; было согласовано изменение формы собственности объекта и устранение конфликта с арендодателем.</p>
        <p>Ключи вернулись организации в декабре 2017 года. После восстановления помещений «Ворота» вновь открылись 10 февраля 2018 года. В конце 2018 года завершилась передача объекта в областную собственность и был заключён новый договор аренды.</p>
        <p>В 2018 году в «Воротах» проходили сотни мероприятий, которые посетили тысячи людей. Содержание и развитие исторического здания обеспечивались в том числе внебюджетными средствами Союза фотохудожников и поддержкой сообщества.</p>
      </details>

      <details>
        <summary>Новая глава</summary>
        <p>29 сентября 2025 года на общем собрании Союза фотохудожников была избрана новая команда управления. Для пространства начался новый этап.</p>
      </details>

      <p style="margin-top:24px"><a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Читать историю на официальном сайте ↗</a></p>
    </article>`;
  }

  // ============================================================
  // GALLERY + VISIT
  // ============================================================
  const gallery = [
    ["Закхаймские ворота — фасад", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],
    ["Интерьер пространства «Ворота»", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"],
    ["Вернисаж в арке ворот", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],
    ["Открытие выставки", "https://vorotagallery.ru/wp-content/uploads/2018/12/img_2786-1920h.jpg"],
    ["Мастер-класс по фотографии", "https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],
    ["Лекция в пространстве", "https://vorotagallery.ru/wp-content/uploads/2019/01/20140516-20140516-img_3639.jpg"],
    ["Экскурсия по выставке", "https://vorotagallery.ru/wp-content/uploads/2019/05/img_3986.jpg"],
    ["Ворота вечером", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor-2.jpg"],
    ["Выставочный зал", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],
    ["Гости вернисажа", "https://vorotagallery.ru/wp-content/uploads/2018/12/img_2790-1920h.jpg"],
    ["Арт-объект во дворе", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_04_full.jpg"],
    ["Концерт в «Воротах»", "https://vorotagallery.ru/wp-content/uploads/2019/05/img_3987.jpg"]
  ];

  function galleryPage() {
    app.innerHTML = heading("Галерея", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
  }

  function visitPage() {
    app.innerHTML = heading("Посещение", "Будем рады видеть вас в «Воротах».") + `
      <div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span>+7 (911) 499-26-82</span></div>
          <div class="r"><b>E-mail</b><span>info@vorotagallery.ru</span></div>
        </div>
        <p><a class="btn" target="_blank" rel="noopener" href="https://yandex.ru/maps/?text=Калининград%20Литовский%20вал%2061">Построить маршрут</a></p>
      </div>`;
  }

  // ============================================================
  // ADMIN
  // ============================================================
  async function adminGuard() {
    const u = await currentUser();
    if (u.role !== "admin") throw new Error("Доступ только для администратора.");
    return u;
  }

  const adminNav = `<div class="tabs admin-nav">
    <a href="#/admin">Обзор</a>
    <a href="#/admin/events">События</a>
    <a href="#/admin/orders">Заказы</a>
    <a href="#/admin/checkin">Проверка билетов</a>
    <a href="#/admin/media">Медиатека</a>
    <a href="#/admin/notifications">Уведомления</a>
  </div>`;

  async function admin(tab = "overview", id) {
    try {
      await adminGuard();
    } catch (e) {
      app.innerHTML = heading("Администрирование") + note(e.message, "error") + btn("#/me", "Войти");
      return;
    }

    if (tab === "checkin") {
      app.innerHTML = heading("Проверка билетов") + adminNav + `
        <form id="checkin-form" class="stack">
          <div><label>Код билета или QR-контент</label><input name="code" required autofocus autocomplete="off"></div>
          <button class="btn">Проверить</button>
        </form>
        <div id="checkin-result" aria-live="polite"></div>`;
      return;
    }

    if (tab === "events") {
      try {
        const items = list(await api("/admin/events?page=1&page_size=100"));
        app.innerHTML = heading("События", "Управление афишей") + adminNav
          + `<div style="margin-bottom:8px">${btn("#/admin/event/new", "Добавить событие")}</div>`
          + tableWrap(`<table>
              <thead><tr><th>Название</th><th>Дата</th><th>Статус</th><th></th></tr></thead>
              <tbody>${items.map(x => `
                <tr>
                  <td>${esc(x.title)}</td>
                  <td>${esc(date(x.date_start))}</td>
                  <td>${esc(x.status)}</td>
                  <td><a class="link" href="#/admin/event/${x.id}">Изменить</a></td>
                </tr>`).join("")}</tbody>
            </table>`);
      } catch (e) {
        app.innerHTML = heading("События") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "event") {
      let e = {};
      if (id !== "new") {
        try { e = await api("/admin/events/" + id); }
        catch (err) {
          app.innerHTML = heading("Событие") + adminNav + note(err.message, "error");
          return;
        }
      }
      const typeOptions = Object.entries(TYPES)
        .map(([k, v]) => `<option value="${k}" ${e.type === k ? "selected" : ""}>${v}</option>`).join("");

      app.innerHTML = heading(id === "new" ? "Новое событие" : "Редактирование события") + adminNav + `
        <form id="event-admin-form" class="stack" style="max-width:760px">
          <input type="hidden" name="id" value="${id === "new" ? "" : id}">
          <div><label>Название</label><input name="title" required value="${esc(e.title || "")}"></div>
          <input type="hidden" name="slug" value="${esc(e.slug || "")}">
          <div><label>Подзаголовок</label><input name="subtitle" value="${esc(e.subtitle || "")}"></div>
          <div><label>Тип</label><select name="type">${typeOptions}</select></div>
          <div><label>Описание события</label><textarea name="description_html" rows="7">${esc(e.description_html || "")}</textarea></div>
          <div>
            <label>Обложка</label>
            <input name="cover_file" type="file" accept="image/jpeg,image/png,image/webp">
            <img id="cover-preview" class="cover-preview" alt="Предпросмотр обложки" ${e.cover_url ? `src="${esc(image(e.cover_url))}"` : "hidden"}>
            <input type="hidden" name="cover_url" value="${esc(e.cover_url || "")}">
          </div>
          <div>
            <label>Дата начала</label>
            <div class="date-entry">
              <input name="date_start" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм" required
                value="${esc(e.date_start ? new Date(e.date_start).toLocaleString("ru-RU", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).replace(",", "") : "")}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(e.date_end ? new Date(e.date_end).toLocaleString("ru-RU", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).replace(",", "") : "")}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Возраст</label><input name="age_limit" value="${esc(e.age_limit || "0+")}"></div>
          <button class="btn">Сохранить событие</button>
        </form>
        ${id !== "new" ? `
          <div class="row" style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
            <button type="button" class="btn outline small" data-event-action="publish" data-id="${id}">Опубликовать</button>
            <button type="button" class="btn outline small" data-event-action="unpublish" data-id="${id}">Снять с публикации</button>
            <button type="button" class="btn outline small" data-event-action="delete" data-id="${id}">Архивировать</button>
          </div>
          <h2 style="margin-top:32px">Типы билетов</h2>
          <div id="ticket-types">${(e.ticket_types || []).map(t => `
            <div class="msg">${esc(t.name)} · ${money(t.price_kopecks)} · осталось ${t.quantity_left == null ? "∞" : t.quantity_left}
              <button type="button" class="link" data-ticket-delete="${t.id}">Удалить</button>
            </div>`).join("")}</div>
          <details>
            <summary>Добавить тип билета</summary>
            <form id="ticket-type-form" class="stack" style="margin-top:8px">
              <input type="hidden" name="event_id" value="${id}">
              <div><label>Название</label><input name="name" required></div>
              <div><label>Цена, копейки</label><input name="price_kopecks" type="number" min="0" value="0" required></div>
              <div><label>Количество (пусто — без лимита)</label><input name="quantity_total" type="number" min="0"></div>
              <div><label>Лимит на заказ</label><input name="per_order_limit" type="number" min="1" value="6"></div>
              <button class="btn outline small">Добавить</button>
            </form>
          </details>` : ""}`;
      return;
    }

    if (tab === "orders") {
      try {
        const items = list(await api("/admin/orders?page=1&page_size=100"));
        app.innerHTML = heading("Заказы") + adminNav + tableWrap(`
          <table>
            <thead><tr><th>Номер</th><th>Покупатель</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>
            <tbody>${items.map(o => `
              <tr>
                <td>${esc(o.number || o.id)}</td>
                <td>${esc(o.buyer_name || o.buyer_email)}</td>
                <td>${money(o.total_kopecks)}</td>
                <td>${esc(o.status)}</td>
                <td><a class="link" href="#/admin/order/${o.id}">Открыть</a></td>
              </tr>`).join("")}</tbody>
          </table>`);
      } catch (e) {
        app.innerHTML = heading("Заказы") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "order") {
      try {
        const o = await api("/admin/orders/" + id);
        app.innerHTML = heading("Заказ " + (o.number || o.id)) + adminNav
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(o.status)}</p>`
          + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity}</p>`).join("")
          + (o.tickets || []).map(t => ticketCard(t)).join("")
          + (o.status === "paid" && o.total_kopecks > 0
            ? `<button type="button" class="btn" data-refund="${id}">Оформить возврат</button>` : "");
      } catch (e) {
        app.innerHTML = heading("Заказ") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "media") {
      try {
        const items = list(await api("/admin/media"));
        app.innerHTML = heading("Медиатека") + adminNav + `
          <form id="media-form" class="stack">
            <div>
              <label>Изображение (JPEG, PNG, WebP до 10 МБ)</label>
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required>
            </div>
            <div><label>Текст</label><input name="alt"></div>
            <button class="btn">Загрузить</button>
          </form>
          <div class="gal" style="margin-top:28px">
            ${items.map(m => `
              <figure>
                <img loading="lazy" src="${esc(image(m.url))}" alt="${esc(m.alt || "")}">
                <figcaption>${esc(m.alt || "")} · <button type="button" class="link" data-media-delete="${m.id}">Удалить</button></figcaption>
              </figure>`).join("")}
          </div>`;
      } catch (e) {
        app.innerHTML = heading("Медиатека") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "notifications") {
      try {
        const items = list(await api("/admin/notifications?page=1&page_size=100"));
        app.innerHTML = heading("Журнал уведомлений") + adminNav
          + items.map(n => `
            <div class="msg">
              <b>${esc(n.channel)}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(n.status)} · ${esc(date(n.created_at))}
            </div>`).join("");
      } catch (e) {
        app.innerHTML = heading("Уведомления") + adminNav + note(e.message, "error");
      }
      return;
    }

    // Overview
    try {
      const a = await api("/admin/analytics/overview");
      const sales = (a.sales_by_day || []).slice().sort((x, y) => String(y.date).localeCompare(String(x.date)));
      app.innerHTML = heading("Панель администратора", "Показатели за последние 30 дней") + adminNav + `
        <div class="kpi">
          <div class="c"><b>${money(a.revenue_kopecks)}</b><span>Выручка</span></div>
          <div class="c"><b>${a.orders_created}</b><span>Создано заказов</span></div>
          <div class="c"><b>${a.orders_paid}</b><span>Оплачено</span></div>
          <div class="c"><b>${a.tickets_sold}</b><span>Продано билетов</span></div>
          <div class="c"><b>${a.registrations}</b><span>Регистрации</span></div>
          <div class="c"><b>${a.checkins}</b><span>Проходы</span></div>
          <div class="c"><b>${Math.round((a.conversion || 0) * 100)}%</b><span>Конверсия</span></div>
        </div>
        <h2>Продажи по дням</h2>
        ${tableWrap(`<table>
          <thead><tr><th>Дата</th><th>Билеты</th><th>Выручка</th></tr></thead>
          <tbody>${sales.map(x => `
            <tr><td>${esc(x.date)}</td><td>${x.tickets}</td><td>${money(x.revenue_kopecks)}</td></tr>`).join("")}</tbody>
        </table>`)}
        <details style="margin-top:24px" open>
          <summary>Популярные события</summary>
          ${tableWrap(`<table>
            <thead><tr><th>Событие</th><th>Билеты</th><th>Выручка</th></tr></thead>
            <tbody>${(a.top_events || []).map(x => `
              <tr><td>${esc(x.title)}</td><td>${x.tickets}</td><td>${money(x.revenue_kopecks)}</td></tr>`).join("")}</tbody>
          </table>`)}
        </details>`;
    } catch (e) {
      app.innerHTML = heading("Админ-панель") + adminNav + note(e.message, "error");
    }
  }

  // ============================================================
  // ROUTER
  // ============================================================
  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean);
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");

    if (!seg.length) return home();
    if (seg[0] === "afisha") return afisha();
    if (seg[0] === "event" && seg[1]) return eventPage(seg[1]);
    if (seg[0] === "me") return mePage();
    if (seg[0] === "password" && seg[1] === "reset") return resetPasswordPage(q.get("token") || "");
    if (seg[0] === "t" && seg[1]) return publicTicket(seg[1]);
    if (seg[0] === "order" && seg[1]) return orderPage(seg[1], q.get("token"));
    if (seg[0] === "checkout" && seg[1] === "result") return checkoutResult(q.get("order_id"), q.get("token"));
    if (seg[0] === "admin") return admin(seg[1] || "overview", seg[2]);
    if (seg[0] === "gallery") return galleryPage();
    if (seg[0] === "about") return aboutPage();
    if (seg[0] === "visit") return visitPage();

    const pages = {
      about: "О пространстве",
      organizatoram: "Организаторам",
      contacts: "Контакты",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    if (!f.id) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (f.id === "order-form") {
        const items = $$("[data-ticket]", f)
          .map(x => ({ ticket_type_id: Number(x.dataset.ticket), quantity: Number(x.value) }))
          .filter(x => x.quantity > 0);
        if (!items.length) throw new Error("Выберите хотя бы один билет.");
        const o = await api("/orders", {
          method: "POST",
          body: JSON.stringify({
            event_id: Number(d.get("event_id")),
            items,
            buyer: { name: d.get("name"), email: d.get("email"), phone: d.get("phone") || null },
            consent: d.get("consent") === "on"
          })
        });
        if (o.guest_token) localStorage.setItem("vorota_guest_order", JSON.stringify({ id: o.id, token: o.guest_token }));
        if (o.confirmation_url) { location.href = o.confirmation_url; return; }
        location.hash = "#/checkout/result?order_id=" + o.id + "&token=" + encodeURIComponent(o.guest_token || "");
        return;
      }

      if (f.id === "login-form" || f.id === "register-form") {
        const isLogin = f.id === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        location.hash = "#/afisha";
        return;
      }

      if (f.id === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (f.id === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (f.id === "profile-form") {
        await api("/me", {
          method: "PATCH",
          body: JSON.stringify({
            name: d.get("name"),
            phone: d.get("phone") || null,
            notify_email: d.get("notify_email") === "on",
            notify_telegram: d.get("notify_telegram") === "on"
          })
        });
        $("#profile-message").innerHTML = note("Профиль сохранён.", "success");
        return;
      }

      if (f.id === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(t.status)}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (f.id === "event-admin-form") {
        const id = d.get("id");
        let coverUrl = d.get("cover_url") || null;
        const coverFile = f.elements.cover_file?.files?.[0];
        if (coverFile) {
          const fd = new FormData();
          fd.append("file", coverFile);
          fd.append("alt", d.get("title") || "");
          const uploaded = await api("/admin/media", { method: "POST", body: fd });
          coverUrl = uploaded.url || uploaded.file_url || uploaded.path || uploaded.media?.url || coverUrl;
        }
        const toIso = (value) => {
          if (!value) return null;
          const v = value.trim();
          const ru = v.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
          if (ru) return new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1]), Number(ru[4] || 12), Number(ru[5] || 0)).toISOString();
          const parsed = new Date(v);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        const body = {
          title: d.get("title"),
          slug: d.get("slug") || undefined,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          age_limit: d.get("age_limit")
        };
        const saved = await api(id ? "/admin/events/" + id : "/admin/events", {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(body)
        });
        toast("Событие сохранено", "ok");
        location.hash = "#/admin/event/" + (saved.id || id);
        return;
      }

      if (f.id === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks")),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit"))
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (f.id === "media-form") {
        const fd = new FormData();
        fd.append("file", f.elements.file.files[0]);
        fd.append("alt", d.get("alt") || "");
        await api("/admin/media", { method: "POST", body: fd });
        toast("Файл загружен", "ok");
        location.hash = "#/admin/media";
        return;
      }
    } catch (e) {
      showError(e);
    } finally {
      delete f.dataset.submitting;
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") { $("nav.main")?.classList.toggle("open"); return; }
    if (t.id === "api-config") {
      ev.preventDefault();
      const current = localStorage.getItem("vorota_api_url") || DEFAULT_API;
      const next = prompt("API URL (без завершающего /):", current);
      if (next !== null && next.trim() !== "") {
        localStorage.setItem("vorota_api_url", next.trim());
        location.reload();
      }
      return;
    }
    if (t.id === "telegram-link") {
      try {
        const r = await api("/me/telegram/link", { method: "POST" });
        if (r.deep_link) window.open(r.deep_link, "_blank", "noopener");
        toast("Откройте Telegram и отправьте /start");
      } catch (e) { toast(e.message, "err"); }
      return;
    }

    const el = t.closest("[data-qr],[data-cancel],[data-event-action],[data-ticket-delete],[data-refund],[data-media-delete]");
    if (!el) return;

    try {
      if (el.dataset.qr) { await showQr(el.dataset.qr); return; }
      if (el.dataset.cancel) {
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const suffix = guest && String(guest.id) === String(el.dataset.cancel)
          ? "?token=" + encodeURIComponent(guest.token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        await api("/admin/media/" + el.dataset.mediaDelete, { method: "DELETE" });
        toast("Файл удалён", "ok");
        render();
        return;
      }
    } catch (e) {
      toast(e.message, "err");
    }
  });

  // ============================================================
  // INIT
  // ============================================================
  document.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.name === "cover_file") {
      const file = el.files && el.files[0];
      const preview = $("#cover-preview");
      if (file && preview) {
        preview.src = URL.createObjectURL(file);
        preview.hidden = false;
      }
    }
    if (el.matches("[data-date-picker]")) {
      const target = document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target && el.value) {
        const [y, m, d] = el.value.split("-");
        const time = (target.value.match(/\s+(\d{2}:\d{2})$/) || [])[1];
        target.value = `${d}.${m}.${y}${time ? " " + time : ""}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) lb.classList.remove("on");
    });
    document.addEventListener("click", (e) => {
      const fig = e.target.closest(".gal figure");
      if (!fig) return;
      const img = fig.querySelector("img");
      const cap = fig.querySelector("figcaption");
      const lbImg = document.getElementById("lb-img");
      const lbCap = document.getElementById("lb-cap");
      if (img && lbImg) {
        lbImg.src = img.src;
        lbImg.alt = img.alt;
        if (lbCap) lbCap.textContent = cap ? cap.textContent : "";
        lb.classList.add("on");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") lb.classList.remove("on");
    });
  }

  window.addEventListener("hashchange", render);

  const isHttp = location.protocol === "http:" || location.protocol === "https:";
  const knownSpaPath = /^\/(checkout\/result|t\/|password\/reset)/;
  if (isHttp && !location.hash && knownSpaPath.test(location.pathname)) {
    location.replace(`/#${location.pathname}${location.search}`);
  } else {
    render();
  }
})();"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  // ============================================================
  // TYPES
  // ============================================================
  const TYPES = {
    exhibition: "Выставка",
    lecture: "Лекция",
    masterclass: "Мастер-класс",
    concert: "Концерт",
    theatre: "Спектакль",
    tour: "Экскурсия",
    other: "Другое"
  };

  // ============================================================
  // HELPERS
  // ============================================================
  const app = document.querySelector("#app");

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  const money = (n) => {
    if (n == null) return "Цена уточняется";
    if (n === 0) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(n / 100);
  };

  const date = (v) => v ? new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
  }).format(new Date(v)) : "Дата уточняется";

  const image = (v) => !v ? "" : (/^https?:\/\//i.test(v) ? v : ORIGIN + v);

  const list = (d) => Array.isArray(d) ? d : (d && Array.isArray(d.items) ? d.items : []);

  // ============================================================
  // AUTH STORAGE
  // ============================================================
  const getAccess = () => localStorage.getItem("access_token");
  const getRefresh = () => localStorage.getItem("refresh_token");
  const setTokens = (a, r) => {
    if (a) localStorage.setItem("access_token", a);
    if (r) localStorage.setItem("refresh_token", r);
  };
  const clearTokens = () => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
  };

  // ============================================================
  // TOAST
  // ============================================================
  let toastTimer = null;
  function toast(message, kind = "") {
    const el = $("#toast");
    if (!el) return;
    clearTimeout(toastTimer);
    el.textContent = message;
    el.className = "toast on" + (kind ? " " + kind : "");
    toastTimer = setTimeout(() => el.classList.remove("on"), 3200);
  }

  // ============================================================
  // POLLING + QR CLEANUP
  // ============================================================
  let pollTimer = null;
  let qrUrls = [];
  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }
  function cleanupQrUrls() {
    qrUrls.forEach(u => URL.revokeObjectURL(u));
    qrUrls = [];
  }

  // ============================================================
  // API
  // ============================================================
  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    if (access) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    if (res.status === 401 && !path.startsWith("/auth/") && getRefresh()) {
      const rr = await fetch(API + "/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: getRefresh() })
      });
      if (rr.ok) {
        const pair = await rr.json();
        setTokens(pair.access_token, pair.refresh_token);
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } else {
        clearTokens();
      }
    }

    if (!res.ok) {
      let data = {};
      try { data = await res.json(); } catch {}
      let message = data?.error?.message
        || (typeof data?.detail === "string" ? data.detail : null)
        || `Ошибка API: ${res.status}`;
      const details = data?.error?.details;
      if (Array.isArray(details) && details.length) {
        const extra = details
          .map(d => d.field ? `${d.field}: ${d.message}` : d.message)
          .join("; ");
        message = `${message} (${extra})`;
      }
      const err = new Error(message);
      err.status = res.status;
      err.code = data?.error?.code;
      throw err;
    }

    if (res.status === 204) return null;
    const ct = res.headers.get("content-type") || "";
    return ct.includes("application/json") ? res.json() : res;
  }

  async function currentUser() {
    try {
      return await api("/me");
    } catch (e) {
      if (e.status === 401) throw new Error("Требуется вход в систему.");
      throw e;
    }
  }

  function logout(redirect = true) {
    clearTokens();
    if (redirect) location.hash = "#/me";
  }

  // ============================================================
  // UI BLOCKS
  // ============================================================
  function note(text, kind = "") {
    const cls = kind === "success" ? "ok" : kind === "error" ? "err" : "";
    return `<div class="alert ${cls}">${esc(text)}</div>`;
  }

  function heading(title, sub = "") {
    return `<div class="sec"><div><div class="kick">Арт-пространство «Ворота»</div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div></div>`;
  }

  function btn(href, label, cls = "") {
    return `<a class="btn ${cls}" href="${href}">${esc(label)}</a>`;
  }

  // ============================================================
  // CARDS
  // ============================================================
  const OFFICIAL_POSTERS = [
    { match: /красный фонарь/i, url: "https://vorotagallery.ru/wp-content/uploads/2026/11/1280%D1%85771_%D0%BA%D1%80%D0%B0%D1%81%D0%BD%D1%8B%D0%B9-%D1%84%D0%BE%D0%BD%D0%B0%D1%80%D1%8C3.jpg" },
    { match: /свет и цвет/i, url: "https://vorotagallery.ru/wp-content/uploads/2025/10/light-color-anons-700x367.png" },
    { match: /там, за туманами/i, url: "https://vorotagallery.ru/wp-content/uploads/2025/08/fogs-anons-700x367.jpg" }
  ];
  function officialPoster(e) { return OFFICIAL_POSTERS.find(p => p.match.test(e.title || ""))?.url || ""; }

  function eventCard(e) {
    const poster = officialPoster(e) || (e.cover_url ? image(e.cover_url) : "");
    const cover = poster
      ? `<img loading="lazy" src="${esc(poster)}" alt="Афиша: ${esc(e.title)}">`
      : `<div class="poster-placeholder">Афиша скоро появится</div>`;
    const price = e.is_free ? "Бесплатно" : money(e.min_price_kopecks);
    return `
      <article class="card">
        <a class="ph" href="#/event/${encodeURIComponent(e.slug)}">
          ${cover}
          <span class="tag">${esc(TYPES[e.type] || "Событие")}</span>
        </a>
        <div class="body">
          <div class="kick">${esc(date(e.date_start))}</div>
          <h3><a href="#/event/${encodeURIComponent(e.slug)}">${esc(e.title)}</a></h3>
          <div class="date">${esc(e.venue || "Арт-пространство «Ворота»")}</div>
          <div class="row">
            <span class="price">${price}</span>
            <a class="link" href="#/event/${encodeURIComponent(e.slug)}">Подробнее →</a>
          </div>
        </div>
      </article>`;
  }

  function ticketCard(t, opts = {}) {
    const tEvent = t.event || {};
    const tType = t.ticket_type || {};
    const qrBlock = opts.showQr && t.id && getAccess()
      ? `<button type="button" class="btn small outline" data-qr="${t.id}">Показать QR</button><div id="qr-${t.id}"></div>`
      : "";
    const publicLink = t.code
      ? `<p><a class="link" href="#/t/${encodeURIComponent(t.code)}">Публичная страница билета</a></p>`
      : "";
    return `
      <div class="ticket" style="margin:14px 0">
        <div class="kick">Электронный билет</div>
        <h3>${esc(tEvent.title || "Ворота")}</h3>
        <p>${esc(t.holder_name || "")}${tType.name ? ` · ${esc(tType.name)}` : ""}</p>
        <p>${esc(date(tEvent.date_start))}</p>
        ${t.code ? `<p>Код: <b>${esc(t.code)}</b></p>` : ""}
        <p>Статус: ${esc(t.status || "—")}</p>
        ${qrBlock}
        ${publicLink}
      </div>`;
  }

  // ============================================================
  // EVENTS
  // ============================================================
  async function events(params = {}) {
    const raw = { page: "1", page_size: "60", sort: "date_asc", ...params };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) {
      if (v !== "" && v !== null && v !== undefined) {
        q.set(k, String(v));
      }
    }
    return list(await api("/events?" + q.toString()));
  }

  // ============================================================
  // PAGES
  // ============================================================
  function hero() {
    return `
      <section class="hero">
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/visit", "Как нас найти", "woutline")}
          </div>
        </div>
      </section>
      <div class="marquee"><div class="track">ИСКУССТВО <b>✳</b> ГОРОД <b>✳</b> ВСТРЕЧИ <b>✳</b> ВЫСТАВКИ <b>✳</b></div></div>`;
  }

  async function home() {
    app.innerHTML = hero() + heading("Ближайшие события", "Выставки, лекции, мастер-классы и встречи.")
      + `<div class="home-tools">
          <input id="home-search" class="search" placeholder="Найти выставку или событие">
          <select id="home-type" class="search">
            <option value="">Все разделы</option>
            ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}
          </select>
        </div>
        <div id="home-events" class="grid"><p>Загружаем афишу…</p></div>
        <div style="margin-top:28px">${btn("#/afisha", "Вся афиша")} ${btn("#/about", "О пространстве", "outline")}</div>`;
    try {
      const fetched = await events();
      const now = Date.now();
      const all = fetched.filter(e => {
        const end = e.date_end ? new Date(e.date_end).getTime() : (e.date_start ? new Date(e.date_start).getTime() : 0);
        return !end || end >= now;
      });
      const draw = () => {
        const q = ($("#home-search")?.value || "").trim().toLocaleLowerCase("ru");
        const type = $("#home-type")?.value || "";
        const filtered = all.filter(e =>
          (!type || e.type === type) &&
          (!q || [e.title, e.subtitle, e.venue].some(v => String(v || "").toLocaleLowerCase("ru").includes(q)))
        );
        const el = $("#home-events");
        if (el) el.innerHTML = filtered.length
          ? filtered.slice(0, 6).map(eventCard).join("")
          : "<p>По вашему запросу ничего не найдено.</p>";
      };
      $("#home-search")?.addEventListener("input", draw);
      $("#home-type")?.addEventListener("change", draw);
      draw();
    } catch (e) {
      const el = $("#home-events");
      if (el) el.innerHTML = note("Не удалось загрузить события с сервера. " + e.message, "error");
    }
  }

  // ============================================================
  // AFISHA
  // ============================================================
  let afishaState = { q: "", type: "", price: "", sort: "date_asc" };

  async function afisha() {
    const typeButtons = '<button type="button" class="on" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) => `<button type="button" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша", "Выберите событие и оформите билет онлайн.")
      + `<div class="tabs">${typeButtons}</div>`
      + `<div class="home-tools" style="margin:18px 0">
          <input id="q" class="search" placeholder="Поиск по названию" value="${esc(afishaState.q)}">
          <select id="price" class="search">
            <option value="">Любая цена</option>
            <option value="free">Бесплатно</option>
            <option value="paid">Платные</option>
          </select>
          <select id="sort" class="search">
            <option value="date_asc">Сначала ближайшие</option>
            <option value="date_desc">Сначала поздние</option>
            <option value="price_asc">По цене</option>
          </select>
        </div>
        <div id="event-list" class="grid" style="margin-top:24px">Загрузка…</div>`;

    $("#price").value = afishaState.price;
    $("#sort").value = afishaState.sort;

    let timer;
    const load = async () => {
      const el = $("#event-list");
      el.textContent = "Загрузка…";
      try {
        const es = await events(afishaState);
        el.innerHTML = es.length ? es.map(eventCard).join("") : "<p>Событий не найдено.</p>";
      } catch (e) {
        el.innerHTML = note(e.message, "error");
      }
    };

    $("#q").oninput = (e) => {
      afishaState.q = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    $("#price").onchange = (e) => { afishaState.price = e.target.value; load(); };
    $("#sort").onchange = (e) => { afishaState.sort = e.target.value; load(); };
    $$("[data-type]").forEach(b => b.onclick = () => {
      afishaState.type = b.dataset.type;
      $$("[data-type]").forEach(x => x.classList.toggle("on", x === b));
      load();
    });

    await load();
  }

  // ============================================================
  // EVENT PAGE
  // ============================================================
  function orderForm(e) {
    const all = e.ticket_types || [];
    const active = all.filter(t => t.sales_active !== false);

    if (!all.length) {
      return note("Вход свободный — регистрация и покупка билетов не требуются.");
    }
    if (!active.length) {
      return note("Продажи билетов временно закрыты.");
    }

    return `
      <h2>Билеты и регистрация</h2>
      <form id="order-form" class="stack">
        <input type="hidden" name="event_id" value="${e.id}">
        ${active.map(t => `
          <div class="tt">
            <div>
              <b>${esc(t.name)}</b>
              <div class="m">${money(t.price_kopecks)} · осталось ${t.quantity_left == null ? "∞" : t.quantity_left}</div>
            </div>
            <input style="width:100px" type="number" min="0"
              max="${Math.min(t.per_order_limit || 10, t.quantity_left == null ? 99 : t.quantity_left)}"
              value="0" data-ticket="${t.id}">
          </div>`).join("")}
        <div><label>Имя</label><input name="name" required></div>
        <div><label>E-mail</label><input name="email" type="email" required></div>
        <div><label>Телефон</label><input name="phone" type="tel"></div>
        <label class="check"><input type="checkbox" name="consent" required>Согласен(на) на обработку персональных данных.</label>
        <button class="btn">Оформить заказ</button>
        <div id="order-error" class="note"></div>
      </form>`;
  }

  async function eventPage(slug) {
    try {
      const e = await api("/events/" + encodeURIComponent(slug));
      const gallery = (e.gallery_urls || [])
        .map(u => `<img style="margin-top:14px" src="${esc(image(u))}" alt="">`).join("");
      const links = (e.external_links || []).length
        ? `<h2>Купить на других площадках</h2>
           ${e.external_links.map(l => `<p><a class="link" target="_blank" rel="noopener" href="${esc(l.url)}">${esc(l.platform)}</a></p>`).join("")}`
        : "";
      app.innerHTML = `
        <div class="crumb"><a href="#/">Главная</a> / <a href="#/afisha">Афиша</a></div>
        <div class="split">
          <div>
            ${e.cover_url ? `<img src="${esc(image(e.cover_url))}" alt="${esc(e.title)}">` : ""}
            ${gallery}
          </div>
          <div class="page">
            <div class="kick">${esc(TYPES[e.type] || "Событие")}</div>
            <h1>${esc(e.title)}</h1>
            <p>${esc(e.subtitle || "")}</p>
            <div class="info">
              <div class="r"><b>Дата</b><span>${esc(date(e.date_start))}${e.date_end ? " — " + esc(date(e.date_end)) : ""}</span></div>
              <div class="r"><b>Место</b><span>${esc(e.venue || "Ворота")}</span></div>
              <div class="r"><b>Адрес</b><span>${esc(e.address || "Калининград, Литовский вал, 61")}</span></div>
              <div class="r"><b>Возраст</b><span>${esc(e.age_limit || "—")}</span></div>
            </div>
            <div class="desc">${e.description_html || ""}</div>
            ${links}
            ${orderForm(e)}
          </div>
        </div>`;
    } catch (e) {
      app.innerHTML = heading("Событие не найдено") + note(e.message, "error");
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id) {
    try {
      const headers = { Authorization: "Bearer " + getAccess() };
      const res = await fetch(API + "/tickets/" + id + "/qr.png", { headers });
      if (!res.ok) throw new Error("Не удалось загрузить QR-код");
      const url = URL.createObjectURL(await res.blob());
      qrUrls.push(url);
      const el = $("#qr-" + id);
      if (el) el.innerHTML = `<img style="width:190px;height:190px;margin:12px auto" alt="QR билета" src="${url}">`;
    } catch (e) {
      toast(e.message, "err");
    }
  }

  // ============================================================
  // AUTH PAGE
  // ============================================================
  async function authPage(message = "", mode = "login") {
    app.innerHTML = heading("Личный кабинет") + `
      <div style="max-width:520px;margin:0 auto">
        <form id="login-form" class="stack" ${mode !== "login" ? "hidden" : ""}>
          <h3>Вход</h3>
          <label>E-mail<input name="email" type="email" autocomplete="email" required></label>
          <label>Пароль<input name="password" type="password" autocomplete="current-password" required></label>
          <div class="auth-links">
            <button type="button" data-auth-mode="register">Регистрация</button>
            <button type="button" data-auth-mode="forgot">Забыл пароль</button>
          </div>
          <button class="btn">Войти</button>
        </form>
        <form id="register-form" class="stack" ${mode !== "register" ? "hidden" : ""}>
          <h3>Регистрация</h3>
          <label>Имя<input name="name" required></label>
          <label>E-mail<input name="email" type="email" required></label>
          <label>Пароль (от 8 символов)<input name="password" type="password" minlength="8" required></label>
          <button type="button" class="auth-back" data-auth-mode="login">← Вернуться ко входу</button>
          <button class="btn">Зарегистрироваться</button>
        </form>
        <form id="forgot-form" class="stack" ${mode !== "forgot" ? "hidden" : ""}>
          <h3>Восстановление пароля</h3>
          <label>E-mail<input name="email" type="email" required></label>
          <button type="button" class="auth-back" data-auth-mode="login">← Вернуться ко входу</button>
          <button class="btn">Отправить ссылку</button>
        </form>
        <div id="auth-error" class="note">${esc(message)}</div>
      </div>`;
  }

  // ============================================================
  // PROFILE
  // ============================================================
  async function mePage() {
    if (!getAccess()) { await authPage(); return; }
    try {
      const [u, od, up, pa] = await Promise.all([
        api("/me"),
        api("/me/orders?page=1&page_size=50"),
        api("/me/tickets?scope=upcoming"),
        api("/me/tickets?scope=past"),
      ]);
      const orders = list(od);
      const tickets = list(up);
      const past = list(pa);

      const telegramBlock = u.telegram_chat_id
        ? `<p class="note">Telegram привязан. ${u.notify_telegram ? "Уведомления включены." : "Уведомления выключены."}</p>`
        : `<p class="note">Telegram не привязан. <button type="button" class="link" id="telegram-link">Привязать Telegram</button></p>`;

      app.innerHTML = heading("Личный кабинет", "Здравствуйте, " + (u.name || u.email))
        + `<button type="button" class="btn outline" id="logout">Выйти</button>`
        + `<div class="split" style="margin-top:24px">
            <div>
              <form id="profile-form" class="stack">
                <h3>Профиль</h3>
                <label>Имя<input name="name" value="${esc(u.name)}" required></label>
                <label>Телефон<input name="phone" value="${esc(u.phone || "")}"></label>
                <label class="check"><input type="checkbox" name="notify_email" ${u.notify_email ? "checked" : ""}>Уведомления по e-mail</label>
                <label class="check"><input type="checkbox" name="notify_telegram" ${u.notify_telegram ? "checked" : ""}>Уведомления Telegram</label>
                <button class="btn">Сохранить профиль</button>
              </form>
              <div style="margin-top:16px">${telegramBlock}</div>
              <div id="profile-message"></div>
            </div>
            <div>
              <h3>Предстоящие билеты</h3>
              ${tickets.length ? tickets.map(t => ticketCard(t, { showQr: true })).join("") : "<p>Пока нет билетов.</p>"}
              <h3 style="margin-top:24px">Прошедшие билеты</h3>
              ${past.length ? past.map(t => ticketCard(t, { showQr: true })).join("") : "<p>Нет прошедших билетов.</p>"}
            </div>
          </div>
          <h2>Заказы</h2>
          <table>
            <thead><tr><th>Номер</th><th>Дата</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>
            <tbody>
              ${orders.map(o => `
                <tr>
                  <td>${esc(o.number || o.id)}</td>
                  <td>${esc(date(o.created_at))}</td>
                  <td>${money(o.total_kopecks)}</td>
                  <td>${esc(o.status)}</td>
                  <td>
                    <a class="link" href="#/order/${o.id}">Открыть</a>
                    ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>`;
      [...tickets, ...past].forEach(t => { if (t.id) showQr(t.id); });
    } catch (e) {
      logout(false);
      await authPage(e.message);
    }
  }

  // ============================================================
  // ORDER PAGE
  // ============================================================
  async function orderPage(id, queryToken) {
    try {
      const o = await api("/orders/" + id + (queryToken ? "?token=" + encodeURIComponent(queryToken) : ""));
      app.innerHTML = heading("Заказ " + (o.number || o.id))
        + note("Статус: " + o.status)
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks)}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}">Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    app.innerHTML = heading("Проверяем оплату", "Пожалуйста, не закрывайте страницу.")
      + `<div id="payment-status">${note("Получаем статус заказа…")}</div>`;
    let attempts = 0;
    const check = async () => {
      try {
        const url = "/orders/" + id + (guest ? "?token=" + encodeURIComponent(guest) : "");
        const o = await api(url);
        const el = $("#payment-status");
        if (!el) return;
        if (o.status === "paid") {
          el.innerHTML = note("Оплата подтверждена. Билеты выпущены.", "success")
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + o.status, "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) pollTimer = setTimeout(check, 2500);
        else el.innerHTML += note("Проверка приостановлена. Откройте заказ позже.");
      } catch (e) {
        const el = $("#payment-status");
        if (el) el.innerHTML = note(e.message, "error");
        stopPolling();
      }
    };
    await check();
  }

  // ============================================================
  // PASSWORD RESET
  // ============================================================
  function resetPasswordPage(resetToken) {
    app.innerHTML = heading("Новый пароль", "Введите новый пароль из письма со ссылкой для сброса.")
      + (resetToken
        ? `<form id="reset-form" class="stack">
            <input type="hidden" name="token" value="${esc(resetToken)}">
            <label>Новый пароль<input name="new_password" type="password" minlength="8" required></label>
            <button class="btn">Сохранить новый пароль</button>
          </form>
          <div id="reset-message"></div>`
        : note("В ссылке отсутствует токен сброса.", "error"));
  }

  // ============================================================
  // PUBLIC TICKET
  // ============================================================
  async function publicTicket(code) {
    try {
      const t = await api("/public/tickets/" + encodeURIComponent(code));
      app.innerHTML = heading("Электронный билет") + ticketCard(t);
    } catch (e) {
      app.innerHTML = heading("Билет не найден") + note(e.message, "error");
    }
  }

  // ============================================================
  // CMS PAGES
  // ============================================================
  async function cms(slug, title) {
    try {
      const p = await api("/pages/" + encodeURIComponent(slug));
      app.innerHTML = heading(p.title || title) + `<article class="page">${p.content_html || ""}</article>`;
    } catch (e) {
      app.innerHTML = heading(title) + note(e.message, "error");
    }
  }

  function aboutPage() {
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    app.innerHTML = heading("О нас", "Арт-пространство в исторических Закхаймских воротах.") + `<article class="page about-page">
      <p>«Ворота» — арт-пространство в Калининграде, расположенное в исторических Закхаймских воротах. Здесь проходят выставки, лекции, мастер-классы, встречи и другие культурные события.</p>
      <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
        <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
        <span>Открыть карту и построить маршрут в Яндекс Картах ↗</span>
      </a>
      <h2>История Закхаймских ворот в Кёнигсберге и Калининграде</h2>
      <h3>Ранняя история</h3>
      <p>Закхаймские ворота на нынешнем месте появились в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах вместо прежних деревянных ворот возвели каменное сооружение в его нынешнем архитектурном облике. До 1920-х годов ворота оставались частью оборонительного вала; позднее вал и часть укреплений разобрали, рядом появилась жилая застройка. Во время боёв 1945 года была утрачена черепичная кровля и некоторые декоративные элементы фасада.</p>
      <h3>Наше время</h3>
      <p>В советский и ранний постсоветский периоды здание использовали нерегулярно: здесь размещались склад, магазин стройматериалов, гараж и спортзал. В 2006 году частично отреставрировали фасад и кровлю, а в 2007 году Закхаймские ворота поставили на государственный учёт как объект культурного наследия федерального значения. До 2013 года здание практически пустовало.</p>
      <h3>Создание арт-пространства</h3>
      <p>В 2012 году Союз фотохудожников Калининграда начал общественную ревитализацию здания. Весной 2013 года арт-пространство «Ворота» открылось для горожан. В 2014 году рядом был устроен сад, а к середине 2015 года благодаря инициативе калининградцев преобразились внутренние помещения: появились окна, входная арка, отремонтированные полы и зона кафе.</p>
      <h3>Ворота без Юры</h3>
      <p>Летом 2015 года проект пережил тяжёлую утрату — погибли Юрий Селивёрстов и Алексей Щагин, стоявшие у истоков пространства. Дальнейшую работу поддержало сообщество, сформировавшееся вокруг «Ворот». Независимые кураторы и Союз фотохудожников продолжали культурную программу и искали способы сохранить площадку.</p>
      <h3>Перезагрузка после временного закрытия</h3>
      <p>В 2017 году из-за резкого роста арендной платы и накопившихся разногласий возник кризис: 5 июня арендодатель сменил замки, и организация с горожанами временно потеряли доступ в пространство. За месяц при помощи краудфандинга и частных пожертвований удалось погасить задолженность. В ситуацию включились жители города, культурные организации и региональные власти; было согласовано изменение формы собственности объекта и устранение конфликта с арендодателем.</p>
      <p>Ключи вернулись организации в декабре 2017 года. После восстановления помещений «Ворота» вновь открылись 10 февраля 2018 года. В конце 2018 года завершилась передача объекта в областную собственность и был заключён новый договор аренды. Пространство продолжило развиваться как локальный культурный центр, площадка выставок, арт-резиденций и встреч городских сообществ.</p>
      <p>В 2018 году в «Воротах» проходили сотни мероприятий, которые посетили тысячи людей. Содержание и развитие исторического здания обеспечивались в том числе внебюджетными средствами Союза фотохудожников и поддержкой сообщества.</p>
      <h3>Новая глава</h3>
      <p>29 сентября 2025 года на общем собрании Союза фотохудожников была избрана новая команда управления. Для пространства начался новый этап.</p>
      <p><a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Читать историю на официальном сайте «Ворота» ↗</a></p>
    </article>`;
  }

  // ============================================================
  // GALLERY + VISIT (static)
  // ============================================================
  const gallery = [
    ["Закхаймские ворота — фасад", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],
    ["Интерьер пространства «Ворота»", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"],
    ["Вернисаж в арке ворот", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],
    ["Открытие выставки", "https://vorotagallery.ru/wp-content/uploads/2018/12/img_2786-1920h.jpg"],
    ["Мастер-класс по фотографии", "https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],
    ["Лекция в пространстве", "https://vorotagallery.ru/wp-content/uploads/2019/01/20140516-20140516-img_3639.jpg"],
    ["Экскурсия по выставке", "https://vorotagallery.ru/wp-content/uploads/2019/05/img_3986.jpg"]
  ];

  function galleryPage() {
    app.innerHTML = heading("Галерея", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
  }

  function visitPage() {
    app.innerHTML = heading("Посещение", "Будем рады видеть вас в «Воротах».") + `
      <div class="page">
        <p><b>Адрес:</b> Калининград, ул. Литовский вал, 61, Закхаймские ворота.</p>
        <p><b>Время работы:</b> ежедневно 9:00–21:00.</p>
        <p><b>Телефон:</b> +7 (911) 499-26-82</p>
        <p><b>E-mail:</b> info@vorotagallery.ru</p>
        <p><a class="btn" target="_blank" rel="noopener" href="https://yandex.ru/maps/?text=Калининград%20Литовский%20вал%2061">Построить маршрут</a></p>
      </div>`;
  }

  // ============================================================
  // ADMIN
  // ============================================================
  async function adminGuard() {
    try {
      const u = await currentUser();
      if (u.role !== "admin") throw new Error("Доступ только для администратора.");
      return u;
    } catch (e) {
      throw e;
    }
  }

  const adminNav = `<div class="tabs admin-nav">
    <a href="#/admin">Обзор</a>
    <a href="#/admin/events">События</a>
    <a href="#/admin/orders">Заказы</a>
    <a href="#/admin/checkin">Проверка билетов</a>
    <a href="#/admin/media">Медиатека</a>
    <a href="#/admin/notifications">Уведомления</a>
  </div>`;

  async function admin(tab = "overview", id) {
    try {
      await adminGuard();
    } catch (e) {
      app.innerHTML = heading("Администрирование") + note(e.message, "error") + btn("#/me", "Войти");
      return;
    }

    if (tab === "checkin") {
      app.innerHTML = heading("Проверка билетов") + adminNav + `
        <form id="checkin-form" class="stack">
          <label>Код билета или QR-контент<input name="code" required autofocus></label>
          <button class="btn">Проверить билет</button>
        </form>
        <div id="checkin-result"></div>`;
      return;
    }

    if (tab === "events") {
      try {
        const items = list(await api("/admin/events?page=1&page_size=100"));
        app.innerHTML = heading("События", "Управление афишей") + adminNav
          + btn("#/admin/event/new", "Добавить событие")
          + `<table>
              <thead><tr><th>Название</th><th>Дата</th><th>Статус</th><th></th></tr></thead>
              <tbody>${items.map(x => `
                <tr>
                  <td>${esc(x.title)}</td>
                  <td>${esc(date(x.date_start))}</td>
                  <td>${esc(x.status)}</td>
                  <td><a class="link" href="#/admin/event/${x.id}">Изменить</a></td>
                </tr>`).join("")}</tbody>
            </table>`;
      } catch (e) {
        app.innerHTML = heading("События") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "event") {
      let e = {};
      if (id !== "new") {
        try {
          e = await api("/admin/events/" + id);
        } catch (err) {
          app.innerHTML = heading("Событие") + adminNav + note(err.message, "error");
          return;
        }
      }
      const typeOptions = Object.entries(TYPES)
        .map(([k, v]) => `<option value="${k}" ${e.type === k ? "selected" : ""}>${v}</option>`).join("");

      app.innerHTML = heading(id === "new" ? "Новое событие" : "Редактирование события") + adminNav + `
        <form id="event-admin-form" class="stack" style="max-width:760px">
          <input type="hidden" name="id" value="${id === "new" ? "" : id}">
          <label>Название<input name="title" required value="${esc(e.title || "")}"></label>
          <input type="hidden" name="slug" value="${esc(e.slug || "")}">
          <label>Подзаголовок<input name="subtitle" value="${esc(e.subtitle || "")}"></label>
          <label>Тип<select name="type">${typeOptions}</select></label>
          <label>Описание события<textarea name="description_html" rows="7">${esc(e.description_html || "")}</textarea></label>
          <label>Обложка — загрузить фотографию
            <input name="cover_file" type="file" accept="image/jpeg,image/png,image/webp">
          </label>
          <img id="cover-preview" class="cover-preview" alt="Предпросмотр обложки" ${e.cover_url ? `src="${esc(image(e.cover_url))}"` : "hidden"}>
          <input type="hidden" name="cover_url" value="${esc(e.cover_url || "")}">
          <label>Дата начала</label>
          <div class="date-entry">
            <input name="date_start" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм" required
              value="${esc(e.date_start ? new Date(e.date_start).toLocaleString("ru-RU", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).replace(",", "") : "")}">
            <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
          </div>
          <label>Дата окончания</label>
          <div class="date-entry">
            <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
              value="${esc(e.date_end ? new Date(e.date_end).toLocaleString("ru-RU", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).replace(",", "") : "")}">
            <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
          </div>
          <label>Место<input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></label>
          <label>Возраст<input name="age_limit" value="${esc(e.age_limit || "0+")}"></label>
          <button class="btn">Сохранить событие</button>
        </form>
        ${id !== "new" ? `
          <div class="row" style="margin-top:18px">
            <button type="button" class="btn outline" data-event-action="publish" data-id="${id}">Опубликовать</button>
            <button type="button" class="btn outline" data-event-action="unpublish" data-id="${id}">Снять с публикации</button>
            <button type="button" class="btn outline" data-event-action="delete" data-id="${id}">Архивировать</button>
          </div>
          <h2>Типы билетов</h2>
          <div id="ticket-types">${(e.ticket_types || []).map(t => `
            <div class="msg">${esc(t.name)} · ${money(t.price_kopecks)} · осталось ${t.quantity_left == null ? "∞" : t.quantity_left}
              <button type="button" class="link" data-ticket-delete="${t.id}">Удалить</button>
            </div>`).join("")}</div>
          <form id="ticket-type-form" class="stack">
            <input type="hidden" name="event_id" value="${id}">
            <label>Название<input name="name" required></label>
            <label>Цена, копейки<input name="price_kopecks" type="number" min="0" value="0" required></label>
            <label>Количество (пусто — без лимита)<input name="quantity_total" type="number" min="0"></label>
            <label>Лимит на заказ<input name="per_order_limit" type="number" min="1" value="6"></label>
            <button class="btn outline">Добавить тип билета</button>
          </form>` : ""}`;
      return;
    }

    if (tab === "orders") {
      try {
        const items = list(await api("/admin/orders?page=1&page_size=100"));
        app.innerHTML = heading("Заказы") + adminNav + `
          <table>
            <thead><tr><th>Номер</th><th>Покупатель</th><th>Сумма</th><th>Статус</th><th></th></tr></thead>
            <tbody>${items.map(o => `
              <tr>
                <td>${esc(o.number || o.id)}</td>
                <td>${esc(o.buyer_name || o.buyer_email)}</td>
                <td>${money(o.total_kopecks)}</td>
                <td>${esc(o.status)}</td>
                <td><a class="link" href="#/admin/order/${o.id}">Открыть</a></td>
              </tr>`).join("")}</tbody>
          </table>`;
      } catch (e) {
        app.innerHTML = heading("Заказы") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "order") {
      try {
        const o = await api("/admin/orders/" + id);
        app.innerHTML = heading("Заказ " + (o.number || o.id)) + adminNav
          + `<p>${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(o.status)}</p>`
          + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity}</p>`).join("")
          + (o.tickets || []).map(t => ticketCard(t)).join("")
          + (o.status === "paid" && o.total_kopecks > 0
            ? `<button type="button" class="btn" data-refund="${id}">Оформить возврат</button>` : "");
      } catch (e) {
        app.innerHTML = heading("Заказ") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "media") {
      try {
        const items = list(await api("/admin/media"));
        app.innerHTML = heading("Медиатека") + adminNav + `
          <form id="media-form" class="stack">
            <label>Изображение (JPEG, PNG, WebP до 10 МБ)
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required>
            </label>
            <label>Текст<input name="alt"></label>
            <button class="btn">Загрузить</button>
          </form>
          <div class="gal" style="margin-top:28px">
            ${items.map(m => `
              <figure>
                <img src="${esc(image(m.url))}" alt="${esc(m.alt || "")}">
                <figcaption>${esc(m.alt || "")} · <button type="button" class="link" data-media-delete="${m.id}">Удалить</button></figcaption>
              </figure>`).join("")}
          </div>`;
      } catch (e) {
        app.innerHTML = heading("Медиатека") + adminNav + note(e.message, "error");
      }
      return;
    }

    if (tab === "notifications") {
      try {
        const items = list(await api("/admin/notifications?page=1&page_size=100"));
        app.innerHTML = heading("Журнал уведомлений") + adminNav
          + items.map(n => `
            <div class="msg">
              <b>${esc(n.channel)}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(n.status)} · ${esc(date(n.created_at))}
            </div>`).join("");
      } catch (e) {
        app.innerHTML = heading("Уведомления") + adminNav + note(e.message, "error");
      }
      return;
    }

    // Overview
    try {
      const a = await api("/admin/analytics/overview");
      app.innerHTML = heading("Панель администратора", "Показатели за последние 30 дней") + adminNav + `
        <div class="kpi">
          <div class="c"><b>${money(a.revenue_kopecks)}</b><span>Выручка</span></div>
          <div class="c"><b>${a.orders_created}</b><span>Создано заказов</span></div>
          <div class="c"><b>${a.orders_paid}</b><span>Оплачено</span></div>
          <div class="c"><b>${a.tickets_sold}</b><span>Продано билетов</span></div>
          <div class="c"><b>${a.registrations}</b><span>Регистрации</span></div>
          <div class="c"><b>${a.checkins}</b><span>Проходы</span></div>
          <div class="c"><b>${Math.round((a.conversion || 0) * 100)}%</b><span>Конверсия</span></div>
        </div>
        <h2>Продажи по дням</h2>
        <table>
          <thead><tr><th>Дата</th><th>Билеты</th><th>Выручка</th></tr></thead>
          <tbody>${(a.sales_by_day || []).slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).map(x => `
            <tr><td>${esc(x.date)}</td><td>${x.tickets}</td><td>${money(x.revenue_kopecks)}</td></tr>`).join("")}</tbody>
        </table>
        <h2>Популярные события</h2>
        <table>
          <thead><tr><th>Событие</th><th>Билеты</th><th>Выручка</th></tr></thead>
          <tbody>${(a.top_events || []).map(x => `
            <tr><td>${esc(x.title)}</td><td>${x.tickets}</td><td>${money(x.revenue_kopecks)}</td></tr>`).join("")}</tbody>
        </table>`;
    } catch (e) {
      app.innerHTML = heading("Админ-панель") + adminNav + note(e.message, "error");
    }
  }

  // ============================================================
  // ROUTER
  // ============================================================
  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean);
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");

    if (!seg.length) return home();
    if (seg[0] === "afisha") return afisha();
    if (seg[0] === "event" && seg[1]) return eventPage(seg[1]);
    if (seg[0] === "me") return mePage();
    if (seg[0] === "password" && seg[1] === "reset") return resetPasswordPage(q.get("token") || "");
    if (seg[0] === "t" && seg[1]) return publicTicket(seg[1]);
    if (seg[0] === "order" && seg[1]) return orderPage(seg[1], q.get("token"));
    if (seg[0] === "checkout" && seg[1] === "result") return checkoutResult(q.get("order_id"), q.get("token"));
    if (seg[0] === "admin") return admin(seg[1] || "overview", seg[2]);
    if (seg[0] === "gallery") return galleryPage();
    if (seg[0] === "about") return aboutPage();
    if (seg[0] === "visit") return visitPage();

    const pages = {
      about: "О пространстве",
      organizatoram: "Организаторам",
      contacts: "Контакты",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    if (!f.id) return;
    ev.preventDefault();

    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);

    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (f.id === "order-form") {
        const items = $$("[data-ticket]", f)
          .map(x => ({ ticket_type_id: Number(x.dataset.ticket), quantity: Number(x.value) }))
          .filter(x => x.quantity > 0);
        if (!items.length) throw new Error("Выберите хотя бы один билет.");
        const o = await api("/orders", {
          method: "POST",
          body: JSON.stringify({
            event_id: Number(d.get("event_id")),
            items,
            buyer: {
              name: d.get("name"),
              email: d.get("email"),
              phone: d.get("phone") || null
            },
            consent: d.get("consent") === "on"
          })
        });
        if (o.guest_token) {
          localStorage.setItem("vorota_guest_order", JSON.stringify({ id: o.id, token: o.guest_token }));
        }
        if (o.confirmation_url) {
          location.href = o.confirmation_url;
          return;
        }
        location.hash = "#/checkout/result?order_id=" + o.id + "&token=" + encodeURIComponent(o.guest_token || "");
        return;
      }

      if (f.id === "login-form" || f.id === "register-form") {
        const isLogin = f.id === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST",
          body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        location.hash = "#/afisha";
        return;
      }

      if (f.id === "forgot-form") {
        await api("/auth/password/forgot", {
          method: "POST",
          body: JSON.stringify({ email: d.get("email") })
        });
        $("#auth-error").textContent = "Если аккаунт существует, инструкция отправлена на e-mail.";
        return;
      }

      if (f.id === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({
            token: d.get("token"),
            new_password: d.get("new_password")
          })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (f.id === "profile-form") {
        await api("/me", {
          method: "PATCH",
          body: JSON.stringify({
            name: d.get("name"),
            phone: d.get("phone") || null,
            notify_email: d.get("notify_email") === "on",
            notify_telegram: d.get("notify_telegram") === "on"
          })
        });
        $("#profile-message").innerHTML = note("Профиль сохранён.", "success");
        return;
      }

      if (f.id === "checkin-form") {
        const r = await api("/admin/check-in", {
          method: "POST",
          body: JSON.stringify({ code: d.get("code") })
        });
        const labels = {
          ok: "Вход разрешён",
          already_used: "Билет уже использован",
          invalid: "Билет не найден",
          canceled: "Билет отменён"
        };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(t.status)}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (f.id === "event-admin-form") {
        const id = d.get("id");
        let coverUrl = d.get("cover_url") || null;
        const coverFile = f.elements.cover_file?.files?.[0];
        if (coverFile) {
          const fd = new FormData();
          fd.append("file", coverFile);
          fd.append("alt", d.get("title") || "");
          const uploaded = await api("/admin/media", { method: "POST", body: fd });
          coverUrl = uploaded.url || uploaded.file_url || uploaded.path || uploaded.media?.url || coverUrl;
        }
        const toIso = (value) => {
          if (!value) return null;
          const v = value.trim();
          const ru = v.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
          if (ru) return new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1]), Number(ru[4] || 12), Number(ru[5] || 0)).toISOString();
          const parsed = new Date(v);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        const body = {
          title: d.get("title"),
          slug: d.get("slug") || undefined,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          age_limit: d.get("age_limit")
        };
        const saved = await api(id ? "/admin/events/" + id : "/admin/events", {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(body)
        });
        toast("Событие сохранено", "ok");
        location.hash = "#/admin/event/" + (saved.id || id);
        return;
      }

      if (f.id === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks")),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit"))
        };
        await api("/admin/events/" + id + "/ticket-types", {
          method: "POST",
          body: JSON.stringify(body)
        });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (f.id === "media-form") {
        const fd = new FormData();
        fd.append("file", f.elements.file.files[0]);
        fd.append("alt", d.get("alt") || "");
        await api("/admin/media", { method: "POST", body: fd });
        toast("Файл загружен", "ok");
        location.hash = "#/admin/media";
        return;
      }
    } catch (e) {
      showError(e);
    } finally {
      delete f.dataset.submitting;
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") { $("nav.main")?.classList.toggle("open"); return; }
    if (t.id === "api-config") {
      ev.preventDefault();
      const current = localStorage.getItem("vorota_api_url") || DEFAULT_API;
      const next = prompt("API URL (без завершающего /):", current);
      if (next !== null && next.trim() !== "") {
        localStorage.setItem("vorota_api_url", next.trim());
        location.reload();
      }
      return;
    }
    if (t.id === "telegram-link") {
      try {
        const r = await api("/me/telegram/link", { method: "POST" });
        if (r.deep_link) window.open(r.deep_link, "_blank", "noopener");
        toast("Откройте Telegram и отправьте /start");
      } catch (e) { toast(e.message, "err"); }
      return;
    }

    const el = t.closest("[data-qr],[data-cancel],[data-event-action],[data-ticket-delete],[data-refund],[data-media-delete]");
    if (!el) return;

    try {
      if (el.dataset.qr) { await showQr(el.dataset.qr); return; }
      if (el.dataset.cancel) {
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const suffix = guest && String(guest.id) === String(el.dataset.cancel)
          ? "?token=" + encodeURIComponent(guest.token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        await api("/admin/media/" + el.dataset.mediaDelete, { method: "DELETE" });
        toast("Файл удалён", "ok");
        render();
        return;
      }
    } catch (e) {
      toast(e.message, "err");
    }
  });

  // ============================================================
  // INIT
  // ============================================================
  document.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.name === "cover_file") {
      const file = el.files && el.files[0];
      const preview = $("#cover-preview");
      if (file && preview) {
        preview.src = URL.createObjectURL(file);
        preview.hidden = false;
      }
    }
    if (el.matches("[data-date-picker]")) {
      const target = document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target && el.value) {
        const [y, m, d] = el.value.split("-");
        const time = (target.value.match(/\s+(\d{2}:\d{2})$/) || [])[1];
        target.value = `${d}.${m}.${y}${time ? " " + time : ""}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) lb.classList.remove("on");
    });
    document.addEventListener("click", (e) => {
      const fig = e.target.closest(".gal figure");
      if (!fig) return;
      const img = fig.querySelector("img");
      const cap = fig.querySelector("figcaption");
      const lbImg = document.getElementById("lb-img");
      const lbCap = document.getElementById("lb-cap");
      if (img && lbImg) {
        lbImg.src = img.src;
        lbImg.alt = img.alt;
        if (lbCap) lbCap.textContent = cap ? cap.textContent : "";
        lb.classList.add("on");
      }
    });
  }

  window.addEventListener("hashchange", render);

  const isHttp = location.protocol === "http:" || location.protocol === "https:";
  const knownSpaPath = /^\/(checkout\/result|t\/|password\/reset)/;
  if (isHttp && !location.hash && knownSpaPath.test(location.pathname)) {
    location.replace(`/#${location.pathname}${location.search}`);
  } else {
    render();
  }
})();
