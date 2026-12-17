"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  if (location.protocol === "https:" && API.startsWith("http://")) {
    console.error(
      "[vorota] API base is http:// on an https page — all requests will be blocked. " +
      "Configure an HTTPS API URL via localStorage['vorota_api_url'] or update DEFAULT_API."
    );
  }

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

  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  const slugify = (value) => String(value ?? "")
    .toLowerCase()
    .split("")
    .map(ch => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const money = (n, opts = {}) => {
    if (n == null) return "Цена уточняется";
    if (n === 0 && !opts.forceRubles) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" })
      .format(Math.round(n) / 100);
  };

  const dateInputValue = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
      timeZone: "Europe/Kaliningrad"
    }).format(d).replace(",", "");
  };

  const date = (v) => {
    if (!v) return "Дата уточняется";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "Дата уточняется";
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
    }).format(d);
  };

  const image = (v) => {
    if (!v) return "";
    if (/^(https?:|data:|\/\/)/i.test(v)) return v;
    return ORIGIN + (v.startsWith("/") ? "" : "/") + v;
  };
  const list = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.items)) return d.items;
    if (Array.isArray(d.results)) return d.results;
    if (Array.isArray(d.data)) return d.data;
    return [];
  };

  // ============================================================
  // STATUS LABELS
  // ============================================================
  const ORDER_STATUS = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    canceled: "Отменён",
    expired: "Истёк",
    refunded: "Возвращён"
  };
  const TICKET_STATUS = {
    issued: "Выпущен",
    used: "Использован",
    canceled: "Отменён"
  };
  const EVENT_STATUS = {
    draft: "Черновик",
    published: "Опубликовано",
    archived: "В архиве"
  };
  const NOTIFY_STATUS = {
    sent: "Отправлено",
    failed: "Ошибка",
    logged: "Записано в журнал"
  };
  const NOTIFY_CHANNEL = { email: "E-mail", telegram: "Telegram" };

  const lbl = (map, v) => map[v] || v || "—";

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
  let refreshPromise = null;
  async function refreshTokensOnce() {
    if (refreshPromise) return refreshPromise;
    const rt = getRefresh();
    if (!rt) return Promise.reject(new Error("no refresh token"));
    refreshPromise = fetch(API + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt })
    }).then(async (rr) => {
      if (!rr.ok) throw new Error("refresh failed");
      const pair = await rr.json();
      setTokens(pair.access_token, pair.refresh_token);
      return pair;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    const PUBLIC_PATHS = /^\/(events|pages|public\/|auth\/)/;
    if (access && !PUBLIC_PATHS.test(path)) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    const hasGuestToken = /[?&]token=/.test(path);
    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken && getRefresh()) {
      try {
        const pair = await refreshTokensOnce();
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } catch {
        clearTokens();
      }
    }

    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken) {
      clearTokens();
      const here = location.hash.slice(1) || "/";
      if (!here.startsWith("/me") && !here.startsWith("/password/")) {
        sessionStorage.setItem("vorota_post_login", here);
        location.hash = "#/me";
        toast("Сессия истекла. Войдите заново.", "err");
      }
      throw new Error("Требуется вход в систему.");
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
    if (redirect) {
      if (location.hash === "#/me") render();
      else location.hash = "#/me";
    }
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
    const s = String(href || "");
    const safe = /^https?:\/\//i.test(s) || s.startsWith("#/") || s.startsWith("/") ? s : "#";
    return `<a class="btn ${cls}" href="${esc(safe)}">${esc(label)}</a>`;
  }

  function externalLink(l) {
    const s = String(l.url || "");
    const safe = /^https?:\/\//i.test(s) ? s : "#";
    return `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">${esc(l.platform)} ↗</a>`;
  }

  function tableWrap(inner) {
    return `<div class="table-wrap">${inner}</div>`;
  }

  function pageBanner(url, alt) {
    return `<figure class="page-banner"><img loading="lazy" src="${esc(url)}" alt="${esc(alt)}"></figure>`;
  }

  // Убираем дублирующий заголовок из CMS-контента:
  // если content_html начинается с <h1>…</h1> или <h2>…</h2>, повторяющего заголовок страницы.
  function stripDuplicateHeading(html, title) {
    if (!html) return "";
    let out = String(html).trim();
    // 1. Ведущий <h1> убираем всегда, т.к. заголовок страницы уже выводит heading()
    out = out.replace(/^<h1\b[^>]*>[\s\S]*?<\/h1>\s*/i, "").trim();
    // 2. Ведущий <h2> убираем, если его текст совпадает с названием страницы
    if (title) {
      const wanted = String(title).replace(/<[^>]+>/g, "").trim().toLowerCase();
      out = out.replace(/^<h2\b[^>]*>([\s\S]*?)<\/h2>\s*/i, (full, inner) => {
        const text = inner.replace(/<[^>]+>/g, "").trim().toLowerCase();
        return text === wanted ? "" : full;
      }).trim();
      // На случай, если после h1 остался ещё один h2 с тем же текстом
      out = out.replace(/^<h2\b[^>]*>([\s\S]*?)<\/h2>\s*/i, (full, inner) => {
        const text = inner.replace(/<[^>]+>/g, "").trim().toLowerCase();
        return text === wanted ? "" : full;
      }).trim();
    }
    return out;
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
    const price = e.is_free ? "Бесплатно"
      : (e.min_price_kopecks == null ? "Цена уточняется"
         : (e.min_price_kopecks === 0 ? "от 0 ₽" : money(e.min_price_kopecks)));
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
    const canShowQr = !!getAccess();
    const qrBlock = opts.showQr && t.id && canShowQr
      ? `<button type="button" class="btn small outline" data-qr="${t.id}"${opts.guestToken ? ` data-qr-token="${esc(opts.guestToken)}"` : ""}>Показать QR</button><div id="qr-${t.id}"></div>`
      : (opts.showQr && opts.guestToken && t.id
          ? `<p class="note">QR-код билета отправлен на e-mail покупателя. Покажите его из письма или откройте публичную страницу билета.</p>`
          : "");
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
        <p>Статус: ${esc(lbl(TICKET_STATUS, t.status))}</p>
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
        <div class="bg"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/contacts", "Как нас найти", "woutline")}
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
    const typeButtons = '<button type="button" class="' + (afishaState.type === "" ? "on" : "") + '" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) =>
        `<button type="button" class="${afishaState.type === k ? "on" : ""}" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша событий", "Выберите событие и оформите билет онлайн.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg", "Интерьер пространства «Ворота»")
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
      if (!el) return;
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        const el2 = $("#event-list");
        if (!el2) return;
        el2.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        const el2 = $("#event-list");
        if (el2) el2.innerHTML = note(e.message, "error");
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
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}`)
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
      if (e.status === 404) {
        app.innerHTML = heading("Событие не найдено") + note(e.message, "error")
          + btn("#/afisha", "К афише");
      } else {
        app.innerHTML = heading("Не удалось загрузить событие")
          + note("Проверьте соединение и попробуйте ещё раз. " + e.message, "error")
          + `<button type="button" class="btn outline" onclick="location.reload()">Повторить</button>`;
      }
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id, guestToken) {
    try {
      const q = guestToken ? "?token=" + encodeURIComponent(guestToken) : "";
      const res = await api("/tickets/" + id + "/qr.png" + q);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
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
    const active = app.querySelector("form.stack:not([hidden]) input");
    if (active) active.focus();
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
            ${past.length ? past.map(t => ticketCard(t, { showQr: false })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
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
                      <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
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
        + note("Статус: " + lbl(ORDER_STATUS, o.status))
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks, { forceRubles: true })}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: queryToken })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}"${queryToken ? ` data-cancel-token="${esc(queryToken)}"` : ""}>Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    if (!id) {
      app.innerHTML = heading("Проверяем оплату")
        + note("Не указан номер заказа. Откройте заказ из личного кабинета или проверьте письмо с подтверждением.", "error")
        + btn("#/me", "В личный кабинет");
      return;
    }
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
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: guest })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + lbl(ORDER_STATUS, o.status), "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) {
          pollTimer = setTimeout(check, 2500);
        } else {
          el.innerHTML = note("Проверка приостановлена. Если оплата прошла, заказ появится в личном кабинете.")
            + btn("#/me", "Открыть личный кабинет")
            + (guest ? btn(`#/order/${id}?token=${encodeURIComponent(guest)}`, "Открыть заказ", "outline") : "");
        }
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
      const pageTitle = p.title || title;
      const cleanHtml = stripDuplicateHeading(p.content_html || "", pageTitle);
      app.innerHTML = heading(pageTitle) + `<article class="page">${cleanHtml}</article>`;
    } catch (e) {
      app.innerHTML = heading(title) + note(e.message, "error");
    }
  }

  // ============================================================
  // HISTORY (полный текст с vorotagallery.ru/about/history/)
  // ============================================================
  function historyPage() {
    app.innerHTML = heading("История Закхаймских ворот", "Кёнигсберг и Калининград")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor-2.jpg", "Закхаймские ворота вечером")
      + `<article class="page about-page">
        <p>Смотрите также информацию в Википедии:
          <a class="link" href="https://ru.wikipedia.org/wiki/Закхаймские_ворота" target="_blank" rel="noopener">RU</a> ·
          <a class="link" href="https://en.wikipedia.org/wiki/Sackheim_Gate" target="_blank" rel="noopener">EN</a> ·
          <a class="link" href="https://de.wikipedia.org/wiki/Sackheimer_Tor" target="_blank" rel="noopener">DE</a>.
        </p>

        <details open>
          <summary>Ранняя история</summary>
          <p>Закхаймские ворота на нынешнем месте появились ещё в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах, вместо прежних деревянных ворот в ходе реконструкции вального кольца, были возведены ворота в их сегодняшнем виде. До двадцатых годов XX века ворота являлись частью вала. Движение осуществлялось через створ, пока вал и часть оборонительных сооружений, примыкающих к воротам, не были демонтированы.</p>
          <p>На месте вала в тридцатые годы к воротам был пристроен жилой дом, ров перед воротами существенно засыпан, а вместо раздвижного моста через него сооружён обычный.</p>
          <p>При боевых действиях в 1945 году скатная кровля с черепичным покрытием, возведённая на воротах после демонтажа вала, была утрачена. Как, впоследствии, орёл над входом и барельефы в медальонах на фасаде со стороны города.</p>
        </details>

        <details>
          <summary>Наше время</summary>
          <p>Советское и раннее постсоветское время характеризуется несистематическим использованием ворот. Они были складом, магазином стройматериалов, гаражом системы городского хозяйства, спортзалом и т.п. Большую часть времени объект никак регулярно не эксплуатировался и захламлялся. Примыкающий жилой дом к девяностым годам двадцатого века также достиг полуруинированного заброшенного состояния.</p>
          <p>На волне подготовки 750-летия города Закхаймские ворота были переданы в федеральную собственность в лице региональной структуры Росстандарта (в то время Ростехрегулирования). Из средств федерального бюджета в 2006 году частично был отреставрирован фасад и отремонтирована кровля, а в 2007 году ворота были поставлены на государственный учёт как объект культурного наследия федерального значения. Предметом государственной охраны определены фасад и внешний архитектурный облик объекта.</p>
          <p>Бюджетным учреждением, осуществлявшим оперативное управление объектом, тогда озвучивались планы создания в воротах музея мер и весов. Но за следующие семь лет ничего в данном направлении сделано не было, и ворота пустовали вплоть до 2013 года, когда они впервые открылись для горожан в ревитализованном, привычном сегодня состоянии.</p>
        </details>

        <details>
          <summary>Создание арт-пространства</summary>
          <p>В 2012 году руководитель калининградской общественной организации фотохудожников Юрий Селивёрстов искал пространство для нового культурного развития. Юрия связывала крепкая дружба с Алексеем Щагиным, связанным по работе с Закхаймскими воротами. В итоге выбор пал именно на них. Организация фотохудожников заключила договор аренды, и начался процесс общественной ревитализации пространства.</p>
          <p>Юрий был значимым, ярким человеком в регионе, способным искать и вдохновлять единомышленников. Их было много и среди активной молодёжи, и среди культурного сообщества города. С помощью его команды расчистка и подготовка помещений были завершены к весне 2013 года. Арт-пространство «Ворота» открыло свои двери для выставок и других культурных мероприятий, а в 2014 году в прилегающем к Воротам сквере на благотворительные средства был устроен сад.</p>
          <p>За счёт привлечения внебюджетных ресурсов и энергии инициативных калининградцев к середине 2015 года удалось кардинально изменить внутренний облик ворот: появились нормальные окна и входная арка, были отремонтированы полы и сооружена зона кафе. Также объект стал оборудован отоплением и другими внутренними коммуникациями.</p>
          <p>Ворота превратились в место проведения множества событий локального культурного значения. На площадке выросло поколение менеджеров культуры и кураторов.</p>
        </details>

        <details>
          <summary>Ворота без Юры</summary>
          <p>Летом 2015 года страшная трагедия унесла жизни Юрия Селивёрстова и Алексея Щагина. Проект лёг на плечи сообщества, возникшего в Воротах. Менеджерские функции в Воротах с того времени стали выполнять независимые кураторы: Дмитрий Селин, Евгений Макархин, Егор Лучшев, Павел Платон, Кристина Черёмушкина и другие активные калининградцы. Они тесно взаимодействовали с новым руководством организации фотохудожников в лице Ольги Юрицыной.</p>
          <p>Вопреки пережитой трагедии и прогрессирующему экономическому кризису, жизнь в Воротах продолжала бурлить ещё год. Слово «Арт-ворота» прочно вошло в городской словарь.</p>
          <p>После очередной ежегодной оценки в сентябре 2016 года оказалось, что стоимость аренды с 01.01.2017 года для организации фотохудожников вырастет единовременно в три раза (с 25 до 75 тысяч рублей). Накануне нового 2017 года команда независимых кураторов покинула проект.</p>
          <p>Менеджерские функции легли на председателя организации Ольгу Юрицыну. К сожалению, ситуация быстро обострялась. Накопленный к концу весны 2017 года долг организации вместе с категоричной позицией арендодателя, желавшего ликвидировать арт-пространство, создали остро кризисную и практически неразрешимую ситуацию вокруг «Ворот».</p>
          <p>Тем не менее фотохудожники при поддержке всего сообщества нашли в себе силы для кардинальных внутренних изменений в организации. Главное было сохранить Ворота как популярную и влиятельную региональную культурную площадку. Для проведения переговоров с арендодателем, разрешения кризиса отношений и отладки работы пространства в члены организации были приняты Анна Карпенко и Андрей Иванов. Анна Карпенко была избрана руководителем организации.</p>
          <p>Переговорный антикризисный план, несмотря на ощутимое быстрое сокращение задолженности за аренду, не сработал. Пятого июня 2017 года арендодатель силовым способом, заменив замки, лишил организацию и горожан доступа в пространство. Началось открытое публичное противостояние между организацией фотохудожников и городскими культурными сообществами с одной стороны и арендодателем — с другой.</p>
          <p>За следующий месяц, при закрытых дверях пространства, благодаря краудфандингу и частным пожертвованиям, удалось полностью ликвидировать задолженность за аренду. Однако вопрос прочно завис в мёртвой точке, пока в конфликт не вмешались представители государства.</p>
        </details>

        <details>
          <summary>Перезагрузка Ворот после временного закрытия</summary>
          <p>Поддержка сотен калининградцев, десятков учреждений культуры и общественных организаций, активное личное участие в ситуации с Воротами Губернатора Калининградской области Антона Алиханова, министра культуры и туризма Андрея Ермака и руководителя регионального представительства Росимущества Натальи Сибирёвой дали результат.</p>
          <p>Летом 2017 года на уровне федерального правительства была согласована передача «Ворот» из федеральной в областную собственность. Был принципиально решён вопрос об устранении из уравнения непереговороспособного арендодателя. С августа 2017 до марта 2019 года со стороны правительства Калининградской области ситуацию курировал вице-премьер Гарри Гольдман.</p>
          <p>Ключ от Ворот вернулся организации фотохудожников только в декабре, пространство было изрядно разгромлено изнутри, поэтому снова открыть двери Ворот для горожан удалось 10 февраля 2018 года. До первого декабря 2018 года Ворота находились в транзитном состоянии, пока не завершились процедуры передачи объекта в областную собственность и не был заключён договор аренды между Союзом фотохудожников и бюджетным учреждением министерства культуры и туризма Калининградской области.</p>
          <p>Союзу фотохудожников за это время удалось перестроить работу Ворот для их экономического выживания в ещё более жёстких условиях аренды и упадка экономики. С точки зрения концепции арт-пространство выросло в локальный культурный центр, точку сборки совершенно разных по роду своей деятельности городских сообществ. Продолжается художественная и выставочная деятельность, Ворота превратились в центр арт-резиденций для художников высокого уровня масштаба целой страны. Аудитория Ворот в 2018 году существенно расширилась как по возрасту, так и по интересам.</p>
          <p>На содержание Ворот (арендная плата, коммунальные и другие услуги, связанные с содержанием объекта культурного наследия) с января 2018 года по май 2019 года «Союз фотохудожников» потратил более 1 300 000 рублей. Количество мероприятий в 2018 году исчислялось сотнями, а посетившими их людьми — тысячами. Ворота остаются одним из ярких пятен в культурной жизни региона.</p>
          <p>Почти через восемь с половиной лет после кризиса 2017 года, 29.09.2025 на общем собрании членов Калининградской региональной общественной организации «Союз фотохудожников», в полном соответствии с Уставом, произошла смена команды управления: избран новый председатель правления Александр Матвеев и члены нового правления Геннадий Филиппович и Сергей Кондратенко. Анна Карпенко и Андрей Иванов вышли из управления организацией и Воротами, началась новая веха в истории места.</p>
          <p>Продолжение следует…</p>
        </details>

        <p style="margin-top:24px">
          <a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Читать историю на официальном сайте ↗</a>
        </p>
      </article>`;
  }

  // ============================================================
  // CONTACTS
  // ============================================================
  function contactsPage() {
    const coords = "54.7167%2C20.5178";
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    const routeUrl = "https://yandex.ru/maps/?rtext=~" + coords + "&rtt=auto";
    app.innerHTML = heading("Как нас найти", "Адрес, часы работы и маршрут до Закхаймских ворот.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg", "Выставочный зал «Ворота»")
      + `<div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span><a class="link" href="tel:+79114992682">+7 (911) 499-26-82</a></span></div>
          <div class="r"><b>E-mail</b><span><a class="link" href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></span></div>
        </div>
        <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
          <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
          <span>Открыть карту и построить маршрут ↗</span>
        </a>
        <div class="contacts-actions">
          <a class="btn" target="_blank" rel="noopener" href="${routeUrl}">Построить маршрут в Яндекс Картах</a>
          <a class="btn outline" target="_blank" rel="noopener" href="${mapUrl}">Открыть на карте</a>
        </div>
      </div>`;
  }

  // ============================================================
  // GALLERY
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
    app.innerHTML = heading("Фотографии пространства", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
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
                  <td>${esc(lbl(EVENT_STATUS, x.status))}</td>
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
                value="${esc(dateInputValue(e.date_start))}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(dateInputValue(e.date_end))}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Адрес</label><input name="address" value="${esc(e.address || "Калининград, ул. Литовский вал, 61")}"></div>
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
          </details>` : ""}
        <div id="admin-form-error" class="note" aria-live="polite"></div>`;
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
                <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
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
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(lbl(ORDER_STATUS, o.status))}</p>`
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
          <div id="admin-form-error" class="note" aria-live="polite"></div>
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
              <b>${esc(lbl(NOTIFY_CHANNEL, n.channel))}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(lbl(NOTIFY_STATUS, n.status))} · ${esc(date(n.created_at))}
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
  function syncActiveNav() {
    const nav = $("nav.main");
    if (!nav) return;
    const here = location.hash || "#/";
    let seg0 = here.replace(/^#\/?/, "").split("?")[0].split("/")[0];
    try { seg0 = decodeURIComponent(seg0); } catch { /* keep raw */ }
    const aliases = {
      event: "afisha",
      order: "me",
      checkout: "me",
      password: "me",
      visit: "contacts",
      about: "history"
    };
    const target = aliases[seg0] || seg0;
    $$("a", nav).forEach((a) => {
      if (a.getAttribute("href") === "#" + (target ? "/" + target : "/")) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
    const adminNavEl = $(".admin-nav");
    if (adminNavEl) {
      const full = here.replace(/^#\/?/, "");
      $$("a", adminNavEl).forEach((a) => {
        const href = a.getAttribute("href") || "";
        const same = full === href.replace(/^#\/?/, "") ||
          (href === "#/admin" && (full === "" || full === "/" || full === "admin"));
        if (same) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    }
  }

  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");
    const burger = $("#burger");
    if (burger) burger.setAttribute("aria-expanded", "false");
    syncActiveNav();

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
    if (seg[0] === "history") return historyPage();
    if (seg[0] === "contacts") return contactsPage();
    if (seg[0] === "visit") return contactsPage();
    if (seg[0] === "about") return historyPage();

    const pages = {
      organizatoram: "Организаторам",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  const HANDLED_FORMS = new Set([
    "order-form", "login-form", "register-form", "forgot-form",
    "reset-form", "profile-form", "checkin-form",
    "event-admin-form", "media-form", "ticket-type-form"
  ]);

  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    const formId = f.getAttribute("id");
    if (!formId || !HANDLED_FORMS.has(formId)) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#admin-form-error") || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (formId === "order-form") {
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

      if (formId === "login-form" || formId === "register-form") {
        const isLogin = formId === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        const back = sessionStorage.getItem("vorota_post_login");
        sessionStorage.removeItem("vorota_post_login");
        location.hash = "#" + (back || "/afisha");
        return;
      }

      if (formId === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (formId === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (formId === "profile-form") {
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

      if (formId === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(lbl(TICKET_STATUS, t.status))}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (formId === "event-admin-form") {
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
          let iso;
          if (ru) {
            iso = `${ru[3]}-${ru[2]}-${ru[1]}T${(ru[4] || "12").padStart(2, "0")}:${(ru[5] || "00").padStart(2, "0")}:00+02:00`;
          } else {
            iso = v;
          }
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        if (!coverUrl && !id) {
          coverUrl = "https://picsum.photos/seed/vorota-event/1200/800";
        }
        const slug = d.get("slug") || slugify(d.get("title")) || ("event-" + Date.now());
        const body = {
          title: d.get("title"),
          slug,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          address: d.get("address") || "Калининград, ул. Литовский вал, 61",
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

      if (formId === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks") || 0),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit") || 1)
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (formId === "media-form") {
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
      f.dataset.submitting = "0";
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") {
      const nav = $("nav.main");
      const open = nav?.classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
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
      if (el.dataset.qr) { await showQr(el.dataset.qr, el.dataset.qrToken || null); return; }
      if (el.dataset.cancel) {
        if (!confirm("Отменить заказ? Билеты будут аннулированы.")) return;
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const token = el.dataset.cancelToken
          || (guest && String(guest.id) === String(el.dataset.cancel) ? guest.token : "");
        const suffix = token ? "?token=" + encodeURIComponent(token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        const question = action === "delete"
          ? "Архивировать событие? Оно исчезнет из афиши."
          : action === "publish"
            ? "Опубликовать событие в афише?"
            : "Снять событие с публикации?";
        if (!confirm(question)) return;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        if (!confirm("Удалить тип билета?")) return;
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        if (!confirm("Оформить возврат по заказу?")) return;
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        if (!confirm("Удалить файл из медиатеки?")) return;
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
    if (el.matches("[data-date-picker]") && el.value) {
      const wrap = el.closest(".date-entry");
      const target = wrap?.querySelector('input[type="text"]')
        || document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target) {
        const [y, m, d] = el.value.split("-");
        const timeMatch = target.value.match(/(\d{2}):(\d{2})/);
        const time = timeMatch ? [timeMatch[1], timeMatch[2]] : ["12", "00"];
        target.value = `${d}.${m}.${y} ${time[0]}:${time[1]}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  let lbReturnFocus = null;
  function closeLightbox() {
    if (!lb) return;
    lb.classList.remove("on");
    const back = lbReturnFocus;
    lbReturnFocus = null;
    if (back && typeof back.focus === "function") back.focus();
  }
  function openLightbox() {
    if (!lb) return;
    lbReturnFocus = document.activeElement;
    lb.classList.add("on");
    lb.focus();
  }
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) closeLightbox();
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
        openLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.classList.contains("on")) return;
      if (e.key === "Escape") { closeLightbox(); return; }
      if (e.key === "Tab") {
        const focusable = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', lb);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === lb)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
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
})();"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  if (location.protocol === "https:" && API.startsWith("http://")) {
    console.error(
      "[vorota] API base is http:// on an https page — all requests will be blocked. " +
      "Configure an HTTPS API URL via localStorage['vorota_api_url'] or update DEFAULT_API."
    );
  }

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

  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  const slugify = (value) => String(value ?? "")
    .toLowerCase()
    .split("")
    .map(ch => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const money = (n, opts = {}) => {
    if (n == null) return "Цена уточняется";
    if (n === 0 && !opts.forceRubles) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" })
      .format(Math.round(n) / 100);
  };

  const dateInputValue = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
      timeZone: "Europe/Kaliningrad"
    }).format(d).replace(",", "");
  };

  const date = (v) => {
    if (!v) return "Дата уточняется";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "Дата уточняется";
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
    }).format(d);
  };

  const image = (v) => {
    if (!v) return "";
    if (/^(https?:|data:|\/\/)/i.test(v)) return v;
    return ORIGIN + (v.startsWith("/") ? "" : "/") + v;
  };
  const list = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.items)) return d.items;
    if (Array.isArray(d.results)) return d.results;
    if (Array.isArray(d.data)) return d.data;
    return [];
  };

  // ============================================================
  // STATUS LABELS
  // ============================================================
  const ORDER_STATUS = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    canceled: "Отменён",
    expired: "Истёк",
    refunded: "Возвращён"
  };
  const TICKET_STATUS = {
    issued: "Выпущен",
    used: "Использован",
    canceled: "Отменён"
  };
  const EVENT_STATUS = {
    draft: "Черновик",
    published: "Опубликовано",
    archived: "В архиве"
  };
  const NOTIFY_STATUS = {
    sent: "Отправлено",
    failed: "Ошибка",
    logged: "Записано в журнал"
  };
  const NOTIFY_CHANNEL = { email: "E-mail", telegram: "Telegram" };

  const lbl = (map, v) => map[v] || v || "—";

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
  let refreshPromise = null;
  async function refreshTokensOnce() {
    if (refreshPromise) return refreshPromise;
    const rt = getRefresh();
    if (!rt) return Promise.reject(new Error("no refresh token"));
    refreshPromise = fetch(API + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt })
    }).then(async (rr) => {
      if (!rr.ok) throw new Error("refresh failed");
      const pair = await rr.json();
      setTokens(pair.access_token, pair.refresh_token);
      return pair;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    const PUBLIC_PATHS = /^\/(events|pages|public\/|auth\/)/;
    if (access && !PUBLIC_PATHS.test(path)) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    const hasGuestToken = /[?&]token=/.test(path);
    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken && getRefresh()) {
      try {
        const pair = await refreshTokensOnce();
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } catch {
        clearTokens();
      }
    }

    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken) {
      clearTokens();
      const here = location.hash.slice(1) || "/";
      if (!here.startsWith("/me") && !here.startsWith("/password/")) {
        sessionStorage.setItem("vorota_post_login", here);
        location.hash = "#/me";
        toast("Сессия истекла. Войдите заново.", "err");
      }
      throw new Error("Требуется вход в систему.");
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
    if (redirect) {
      if (location.hash === "#/me") render();
      else location.hash = "#/me";
    }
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
    const s = String(href || "");
    const safe = /^https?:\/\//i.test(s) || s.startsWith("#/") || s.startsWith("/") ? s : "#";
    return `<a class="btn ${cls}" href="${esc(safe)}">${esc(label)}</a>`;
  }

  function externalLink(l) {
    const s = String(l.url || "");
    const safe = /^https?:\/\//i.test(s) ? s : "#";
    return `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">${esc(l.platform)} ↗</a>`;
  }

  function tableWrap(inner) {
    return `<div class="table-wrap">${inner}</div>`;
  }

  function pageBanner(url, alt) {
    return `<figure class="page-banner"><img loading="lazy" src="${esc(url)}" alt="${esc(alt)}"></figure>`;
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
    const price = e.is_free ? "Бесплатно"
      : (e.min_price_kopecks == null ? "Цена уточняется"
         : (e.min_price_kopecks === 0 ? "от 0 ₽" : money(e.min_price_kopecks)));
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
    const canShowQr = !!getAccess();
    const qrBlock = opts.showQr && t.id && canShowQr
      ? `<button type="button" class="btn small outline" data-qr="${t.id}"${opts.guestToken ? ` data-qr-token="${esc(opts.guestToken)}"` : ""}>Показать QR</button><div id="qr-${t.id}"></div>`
      : (opts.showQr && opts.guestToken && t.id
          ? `<p class="note">QR-код билета отправлен на e-mail покупателя. Покажите его из письма или откройте публичную страницу билета.</p>`
          : "");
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
        <p>Статус: ${esc(lbl(TICKET_STATUS, t.status))}</p>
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
        <div class="bg"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/contacts", "Как нас найти", "woutline")}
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
    const typeButtons = '<button type="button" class="' + (afishaState.type === "" ? "on" : "") + '" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) =>
        `<button type="button" class="${afishaState.type === k ? "on" : ""}" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша событий", "Выберите событие и оформите билет онлайн.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg", "Интерьер пространства «Ворота»")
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
      if (!el) return;
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        const el2 = $("#event-list");
        if (!el2) return;
        el2.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        const el2 = $("#event-list");
        if (el2) el2.innerHTML = note(e.message, "error");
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
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}`)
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
      if (e.status === 404) {
        app.innerHTML = heading("Событие не найдено") + note(e.message, "error")
          + btn("#/afisha", "К афише");
      } else {
        app.innerHTML = heading("Не удалось загрузить событие")
          + note("Проверьте соединение и попробуйте ещё раз. " + e.message, "error")
          + `<button type="button" class="btn outline" onclick="location.reload()">Повторить</button>`;
      }
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id, guestToken) {
    try {
      const q = guestToken ? "?token=" + encodeURIComponent(guestToken) : "";
      const res = await api("/tickets/" + id + "/qr.png" + q);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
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
    const active = app.querySelector("form.stack:not([hidden]) input");
    if (active) active.focus();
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
            ${past.length ? past.map(t => ticketCard(t, { showQr: false })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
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
                      <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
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
        + note("Статус: " + lbl(ORDER_STATUS, o.status))
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks, { forceRubles: true })}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: queryToken })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}"${queryToken ? ` data-cancel-token="${esc(queryToken)}"` : ""}>Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    if (!id) {
      app.innerHTML = heading("Проверяем оплату")
        + note("Не указан номер заказа. Откройте заказ из личного кабинета или проверьте письмо с подтверждением.", "error")
        + btn("#/me", "В личный кабинет");
      return;
    }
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
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: guest })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + lbl(ORDER_STATUS, o.status), "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) {
          pollTimer = setTimeout(check, 2500);
        } else {
          el.innerHTML = note("Проверка приостановлена. Если оплата прошла, заказ появится в личном кабинете.")
            + btn("#/me", "Открыть личный кабинет")
            + (guest ? btn(`#/order/${id}?token=${encodeURIComponent(guest)}`, "Открыть заказ", "outline") : "");
        }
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
  // HISTORY (полный текст с vorotagallery.ru/about/history/)
  // ============================================================
  function historyPage() {
    app.innerHTML = heading("История Закхаймских ворот", "Кёнигсберг и Калининград")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor-2.jpg", "Закхаймские ворота вечером")
      + `<article class="page about-page">
        <p>Смотрите также информацию в Википедии:
          <a class="link" href="https://ru.wikipedia.org/wiki/Закхаймские_ворота" target="_blank" rel="noopener">RU</a> ·
          <a class="link" href="https://en.wikipedia.org/wiki/Sackheim_Gate" target="_blank" rel="noopener">EN</a> ·
          <a class="link" href="https://de.wikipedia.org/wiki/Sackheimer_Tor" target="_blank" rel="noopener">DE</a>.
        </p>

        <details open>
          <summary>Ранняя история</summary>
          <p>Закхаймские ворота на нынешнем месте появились ещё в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах, вместо прежних деревянных ворот в ходе реконструкции вального кольца, были возведены ворота в их сегодняшнем виде. До двадцатых годов XX века ворота являлись частью вала. Движение осуществлялось через створ, пока вал и часть оборонительных сооружений, примыкающих к воротам, не были демонтированы.</p>
          <p>На месте вала в тридцатые годы к воротам был пристроен жилой дом, ров перед воротами существенно засыпан, а вместо раздвижного моста через него сооружён обычный.</p>
          <p>При боевых действиях в 1945 году скатная кровля с черепичным покрытием, возведённая на воротах после демонтажа вала, была утрачена. Как, впоследствии, орёл над входом и барельефы в медальонах на фасаде со стороны города.</p>
        </details>

        <details>
          <summary>Наше время</summary>
          <p>Советское и раннее постсоветское время характеризуется несистематическим использованием ворот. Они были складом, магазином стройматериалов, гаражом системы городского хозяйства, спортзалом и т.п. Большую часть времени объект никак регулярно не эксплуатировался и захламлялся. Примыкающий жилой дом к девяностым годам двадцатого века также достиг полуруинированного заброшенного состояния.</p>
          <p>На волне подготовки 750-летия города Закхаймские ворота были переданы в федеральную собственность в лице региональной структуры Росстандарта (в то время Ростехрегулирования). Из средств федерального бюджета в 2006 году частично был отреставрирован фасад и отремонтирована кровля, а в 2007 году ворота были поставлены на государственный учёт как объект культурного наследия федерального значения. Предметом государственной охраны определены фасад и внешний архитектурный облик объекта.</p>
          <p>Бюджетным учреждением, осуществлявшим оперативное управление объектом, тогда озвучивались планы создания в воротах музея мер и весов. Но за следующие семь лет ничего в данном направлении сделано не было, и ворота пустовали вплоть до 2013 года, когда они впервые открылись для горожан в ревитализованном, привычном сегодня состоянии.</p>
        </details>

        <details>
          <summary>Создание арт-пространства</summary>
          <p>В 2012 году руководитель калининградской общественной организации фотохудожников Юрий Селивёрстов искал пространство для нового культурного развития. Юрия связывала крепкая дружба с Алексеем Щагиным, связанным по работе с Закхаймскими воротами. В итоге выбор пал именно на них. Организация фотохудожников заключила договор аренды, и начался процесс общественной ревитализации пространства.</p>
          <p>Юрий был значимым, ярким человеком в регионе, способным искать и вдохновлять единомышленников. Их было много и среди активной молодёжи, и среди культурного сообщества города. С помощью его команды расчистка и подготовка помещений были завершены к весне 2013 года. Арт-пространство «Ворота» открыло свои двери для выставок и других культурных мероприятий, а в 2014 году в прилегающем к Воротам сквере на благотворительные средства был устроен сад.</p>
          <p>За счёт привлечения внебюджетных ресурсов и энергии инициативных калининградцев к середине 2015 года удалось кардинально изменить внутренний облик ворот: появились нормальные окна и входная арка, были отремонтированы полы и сооружена зона кафе. Также объект стал оборудован отоплением и другими внутренними коммуникациями.</p>
          <p>Ворота превратились в место проведения множества событий локального культурного значения. На площадке выросло поколение менеджеров культуры и кураторов.</p>
        </details>

        <details>
          <summary>Ворота без Юры</summary>
          <p>Летом 2015 года страшная трагедия унесла жизни Юрия Селивёрстова и Алексея Щагина. Проект лёг на плечи сообщества, возникшего в Воротах. Менеджерские функции в Воротах с того времени стали выполнять независимые кураторы: Дмитрий Селин, Евгений Макархин, Егор Лучшев, Павел Платон, Кристина Черёмушкина и другие активные калининградцы. Они тесно взаимодействовали с новым руководством организации фотохудожников в лице Ольги Юрицыной.</p>
          <p>Вопреки пережитой трагедии и прогрессирующему экономическому кризису, жизнь в Воротах продолжала бурлить ещё год. Слово «Арт-ворота» прочно вошло в городской словарь.</p>
          <p>После очередной ежегодной оценки в сентябре 2016 года оказалось, что стоимость аренды с 01.01.2017 года для организации фотохудожников вырастет единовременно в три раза (с 25 до 75 тысяч рублей). Накануне нового 2017 года команда независимых кураторов покинула проект.</p>
          <p>Менеджерские функции легли на председателя организации Ольгу Юрицыну. К сожалению, ситуация быстро обострялась. Накопленный к концу весны 2017 года долг организации вместе с категоричной позицией арендодателя, желавшего ликвидировать арт-пространство, создали остро кризисную и практически неразрешимую ситуацию вокруг «Ворот».</p>
          <p>Тем не менее фотохудожники при поддержке всего сообщества нашли в себе силы для кардинальных внутренних изменений в организации. Главное было сохранить Ворота как популярную и влиятельную региональную культурную площадку. Для проведения переговоров с арендодателем, разрешения кризиса отношений и отладки работы пространства в члены организации были приняты Анна Карпенко и Андрей Иванов. Анна Карпенко была избрана руководителем организации.</p>
          <p>Переговорный антикризисный план, несмотря на ощутимое быстрое сокращение задолженности за аренду, не сработал. Пятого июня 2017 года арендодатель силовым способом, заменив замки, лишил организацию и горожан доступа в пространство. Началось открытое публичное противостояние между организацией фотохудожников и городскими культурными сообществами с одной стороны и арендодателем — с другой.</p>
          <p>За следующий месяц, при закрытых дверях пространства, благодаря краудфандингу и частным пожертвованиям, удалось полностью ликвидировать задолженность за аренду. Однако вопрос прочно завис в мёртвой точке, пока в конфликт не вмешались представители государства.</p>
        </details>

        <details>
          <summary>Перезагрузка Ворот после временного закрытия</summary>
          <p>Поддержка сотен калининградцев, десятков учреждений культуры и общественных организаций, активное личное участие в ситуации с Воротами Губернатора Калининградской области Антона Алиханова, министра культуры и туризма Андрея Ермака и руководителя регионального представительства Росимущества Натальи Сибирёвой дали результат.</p>
          <p>Летом 2017 года на уровне федерального правительства была согласована передача «Ворот» из федеральной в областную собственность. Был принципиально решён вопрос об устранении из уравнения непереговороспособного арендодателя. С августа 2017 до марта 2019 года со стороны правительства Калининградской области ситуацию курировал вице-премьер Гарри Гольдман.</p>
          <p>Ключ от Ворот вернулся организации фотохудожников только в декабре, пространство было изрядно разгромлено изнутри, поэтому снова открыть двери Ворот для горожан удалось 10 февраля 2018 года. До первого декабря 2018 года Ворота находились в транзитном состоянии, пока не завершились процедуры передачи объекта в областную собственность и не был заключён договор аренды между Союзом фотохудожников и бюджетным учреждением министерства культуры и туризма Калининградской области.</p>
          <p>Союзу фотохудожников за это время удалось перестроить работу Ворот для их экономического выживания в ещё более жёстких условиях аренды и упадка экономики. С точки зрения концепции арт-пространство выросло в локальный культурный центр, точку сборки совершенно разных по роду своей деятельности городских сообществ. Продолжается художественная и выставочная деятельность, Ворота превратились в центр арт-резиденций для художников высокого уровня масштаба целой страны. Аудитория Ворот в 2018 году существенно расширилась как по возрасту, так и по интересам.</p>
          <p>На содержание Ворот (арендная плата, коммунальные и другие услуги, связанные с содержанием объекта культурного наследия) с января 2018 года по май 2019 года «Союз фотохудожников» потратил более 1 300 000 рублей. Количество мероприятий в 2018 году исчислялось сотнями, а посетившими их людьми — тысячами. Ворота остаются одним из ярких пятен в культурной жизни региона.</p>
          <p>Почти через восемь с половиной лет после кризиса 2017 года, 29.09.2025 на общем собрании членов Калининградской региональной общественной организации «Союз фотохудожников», в полном соответствии с Уставом, произошла смена команды управления: избран новый председатель правления Александр Матвеев и члены нового правления Геннадий Филиппович и Сергей Кондратенко. Анна Карпенко и Андрей Иванов вышли из управления организацией и Воротами, началась новая веха в истории места.</p>
          <p>Продолжение следует…</p>
        </details>

        <p style="margin-top:24px">
          <a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Читать историю на официальном сайте ↗</a>
        </p>
      </article>`;
  }

  // ============================================================
  // CONTACTS
  // ============================================================
  function contactsPage() {
    const coords = "54.7167%2C20.5178";
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    const routeUrl = "https://yandex.ru/maps/?rtext=~" + coords + "&rtt=auto";
    app.innerHTML = heading("Как нас найти", "Контакты и маршрут до Закхаймских ворот.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg", "Выставочный зал «Ворота»")
      + `<div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span><a class="link" href="tel:+79114992682">+7 (911) 499-26-82</a></span></div>
          <div class="r"><b>E-mail</b><span><a class="link" href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></span></div>
        </div>
        <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
          <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
          <span>Открыть карту и построить маршрут ↗</span>
        </a>
        <div class="contacts-actions">
          <a class="btn" target="_blank" rel="noopener" href="${routeUrl}">Построить маршрут в Яндекс Картах</a>
          <a class="btn outline" target="_blank" rel="noopener" href="${mapUrl}">Открыть на карте</a>
        </div>
      </div>`;
  }

  // ============================================================
  // GALLERY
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
    app.innerHTML = heading("Фотографии пространства", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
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
                  <td>${esc(lbl(EVENT_STATUS, x.status))}</td>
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
                value="${esc(dateInputValue(e.date_start))}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(dateInputValue(e.date_end))}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Адрес</label><input name="address" value="${esc(e.address || "Калининград, ул. Литовский вал, 61")}"></div>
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
          </details>` : ""}
        <div id="admin-form-error" class="note" aria-live="polite"></div>`;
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
                <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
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
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(lbl(ORDER_STATUS, o.status))}</p>`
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
          <div id="admin-form-error" class="note" aria-live="polite"></div>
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
              <b>${esc(lbl(NOTIFY_CHANNEL, n.channel))}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(lbl(NOTIFY_STATUS, n.status))} · ${esc(date(n.created_at))}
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
  function syncActiveNav() {
    const nav = $("nav.main");
    if (!nav) return;
    const here = location.hash || "#/";
    let seg0 = here.replace(/^#\/?/, "").split("?")[0].split("/")[0];
    try { seg0 = decodeURIComponent(seg0); } catch { /* keep raw */ }
    const aliases = {
      event: "afisha",
      order: "me",
      checkout: "me",
      password: "me",
      visit: "contacts",
      about: "history"
    };
    const target = aliases[seg0] || seg0;
    $$("a", nav).forEach((a) => {
      if (a.getAttribute("href") === "#" + (target ? "/" + target : "/")) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
    const adminNavEl = $(".admin-nav");
    if (adminNavEl) {
      const full = here.replace(/^#\/?/, "");
      $$("a", adminNavEl).forEach((a) => {
        const href = a.getAttribute("href") || "";
        const same = full === href.replace(/^#\/?/, "") ||
          (href === "#/admin" && (full === "" || full === "/" || full === "admin"));
        if (same) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    }
  }

  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");
    const burger = $("#burger");
    if (burger) burger.setAttribute("aria-expanded", "false");
    syncActiveNav();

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
    if (seg[0] === "history") return historyPage();
    if (seg[0] === "contacts") return contactsPage();
    if (seg[0] === "visit") return contactsPage();
    if (seg[0] === "about") return historyPage();

    const pages = {
      organizatoram: "Организаторам",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  const HANDLED_FORMS = new Set([
    "order-form", "login-form", "register-form", "forgot-form",
    "reset-form", "profile-form", "checkin-form",
    "event-admin-form", "media-form", "ticket-type-form"
  ]);

  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    const formId = f.getAttribute("id");
    if (!formId || !HANDLED_FORMS.has(formId)) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#admin-form-error") || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (formId === "order-form") {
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

      if (formId === "login-form" || formId === "register-form") {
        const isLogin = formId === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        const back = sessionStorage.getItem("vorota_post_login");
        sessionStorage.removeItem("vorota_post_login");
        location.hash = "#" + (back || "/afisha");
        return;
      }

      if (formId === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (formId === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (formId === "profile-form") {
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

      if (formId === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(lbl(TICKET_STATUS, t.status))}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (formId === "event-admin-form") {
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
          let iso;
          if (ru) {
            iso = `${ru[3]}-${ru[2]}-${ru[1]}T${(ru[4] || "12").padStart(2, "0")}:${(ru[5] || "00").padStart(2, "0")}:00+02:00`;
          } else {
            iso = v;
          }
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        if (!coverUrl && !id) {
          coverUrl = "https://picsum.photos/seed/vorota-event/1200/800";
        }
        const slug = d.get("slug") || slugify(d.get("title")) || ("event-" + Date.now());
        const body = {
          title: d.get("title"),
          slug,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          address: d.get("address") || "Калининград, ул. Литовский вал, 61",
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

      if (formId === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks") || 0),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit") || 1)
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (formId === "media-form") {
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
      f.dataset.submitting = "0";
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") {
      const nav = $("nav.main");
      const open = nav?.classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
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
      if (el.dataset.qr) { await showQr(el.dataset.qr, el.dataset.qrToken || null); return; }
      if (el.dataset.cancel) {
        if (!confirm("Отменить заказ? Билеты будут аннулированы.")) return;
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const token = el.dataset.cancelToken
          || (guest && String(guest.id) === String(el.dataset.cancel) ? guest.token : "");
        const suffix = token ? "?token=" + encodeURIComponent(token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        const question = action === "delete"
          ? "Архивировать событие? Оно исчезнет из афиши."
          : action === "publish"
            ? "Опубликовать событие в афише?"
            : "Снять событие с публикации?";
        if (!confirm(question)) return;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        if (!confirm("Удалить тип билета?")) return;
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        if (!confirm("Оформить возврат по заказу?")) return;
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        if (!confirm("Удалить файл из медиатеки?")) return;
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
    if (el.matches("[data-date-picker]") && el.value) {
      const wrap = el.closest(".date-entry");
      const target = wrap?.querySelector('input[type="text"]')
        || document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target) {
        const [y, m, d] = el.value.split("-");
        const timeMatch = target.value.match(/(\d{2}):(\d{2})/);
        const time = timeMatch ? [timeMatch[1], timeMatch[2]] : ["12", "00"];
        target.value = `${d}.${m}.${y} ${time[0]}:${time[1]}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  let lbReturnFocus = null;
  function closeLightbox() {
    if (!lb) return;
    lb.classList.remove("on");
    const back = lbReturnFocus;
    lbReturnFocus = null;
    if (back && typeof back.focus === "function") back.focus();
  }
  function openLightbox() {
    if (!lb) return;
    lbReturnFocus = document.activeElement;
    lb.classList.add("on");
    lb.focus();
  }
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) closeLightbox();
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
        openLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.classList.contains("on")) return;
      if (e.key === "Escape") { closeLightbox(); return; }
      if (e.key === "Tab") {
        const focusable = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', lb);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === lb)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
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
})();"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  if (location.protocol === "https:" && API.startsWith("http://")) {
    console.error(
      "[vorota] API base is http:// on an https page — all requests will be blocked. " +
      "Configure an HTTPS API URL via localStorage['vorota_api_url'] or update DEFAULT_API."
    );
  }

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

  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  const slugify = (value) => String(value ?? "")
    .toLowerCase()
    .split("")
    .map(ch => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const money = (n, opts = {}) => {
    if (n == null) return "Цена уточняется";
    if (n === 0 && !opts.forceRubles) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" })
      .format(Math.round(n) / 100);
  };

  const dateInputValue = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
      timeZone: "Europe/Kaliningrad"
    }).format(d).replace(",", "");
  };

  const date = (v) => {
    if (!v) return "Дата уточняется";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "Дата уточняется";
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
    }).format(d);
  };

  const image = (v) => {
    if (!v) return "";
    if (/^(https?:|data:|\/\/)/i.test(v)) return v;
    return ORIGIN + (v.startsWith("/") ? "" : "/") + v;
  };
  const list = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.items)) return d.items;
    if (Array.isArray(d.results)) return d.results;
    if (Array.isArray(d.data)) return d.data;
    return [];
  };

  // ============================================================
  // STATUS LABELS
  // ============================================================
  const ORDER_STATUS = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    canceled: "Отменён",
    expired: "Истёк",
    refunded: "Возвращён"
  };
  const TICKET_STATUS = {
    issued: "Выпущен",
    used: "Использован",
    canceled: "Отменён"
  };
  const EVENT_STATUS = {
    draft: "Черновик",
    published: "Опубликовано",
    archived: "В архиве"
  };
  const NOTIFY_STATUS = {
    sent: "Отправлено",
    failed: "Ошибка",
    logged: "Записано в журнал"
  };
  const NOTIFY_CHANNEL = { email: "E-mail", telegram: "Telegram" };

  const lbl = (map, v) => map[v] || v || "—";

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
  let refreshPromise = null;
  async function refreshTokensOnce() {
    if (refreshPromise) return refreshPromise;
    const rt = getRefresh();
    if (!rt) return Promise.reject(new Error("no refresh token"));
    refreshPromise = fetch(API + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt })
    }).then(async (rr) => {
      if (!rr.ok) throw new Error("refresh failed");
      const pair = await rr.json();
      setTokens(pair.access_token, pair.refresh_token);
      return pair;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    const PUBLIC_PATHS = /^\/(events|pages|public\/|auth\/)/;
    if (access && !PUBLIC_PATHS.test(path)) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    const hasGuestToken = /[?&]token=/.test(path);
    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken && getRefresh()) {
      try {
        const pair = await refreshTokensOnce();
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } catch {
        clearTokens();
      }
    }

    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken) {
      clearTokens();
      const here = location.hash.slice(1) || "/";
      if (!here.startsWith("/me") && !here.startsWith("/password/")) {
        sessionStorage.setItem("vorota_post_login", here);
        location.hash = "#/me";
        toast("Сессия истекла. Войдите заново.", "err");
      }
      throw new Error("Требуется вход в систему.");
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
    if (redirect) {
      if (location.hash === "#/me") render();
      else location.hash = "#/me";
    }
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
    const s = String(href || "");
    const safe = /^https?:\/\//i.test(s) || s.startsWith("#/") || s.startsWith("/") ? s : "#";
    return `<a class="btn ${cls}" href="${esc(safe)}">${esc(label)}</a>`;
  }

  function externalLink(l) {
    const s = String(l.url || "");
    const safe = /^https?:\/\//i.test(s) ? s : "#";
    return `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">${esc(l.platform)} ↗</a>`;
  }

  function tableWrap(inner) {
    return `<div class="table-wrap">${inner}</div>`;
  }

  function pageBanner(url, alt) {
    return `<figure class="page-banner"><img loading="lazy" src="${esc(url)}" alt="${esc(alt)}"></figure>`;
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
    const price = e.is_free ? "Бесплатно"
      : (e.min_price_kopecks == null ? "Цена уточняется"
         : (e.min_price_kopecks === 0 ? "от 0 ₽" : money(e.min_price_kopecks)));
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
    const canShowQr = !!getAccess();
    const qrBlock = opts.showQr && t.id && canShowQr
      ? `<button type="button" class="btn small outline" data-qr="${t.id}"${opts.guestToken ? ` data-qr-token="${esc(opts.guestToken)}"` : ""}>Показать QR</button><div id="qr-${t.id}"></div>`
      : (opts.showQr && opts.guestToken && t.id
          ? `<p class="note">QR-код билета отправлен на e-mail покупателя. Покажите его из письма или откройте публичную страницу билета.</p>`
          : "");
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
        <p>Статус: ${esc(lbl(TICKET_STATUS, t.status))}</p>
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
        <div class="bg" style="background-image:url('https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg')"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/contacts", "Как нас найти", "woutline")}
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
    const typeButtons = '<button type="button" class="' + (afishaState.type === "" ? "on" : "") + '" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) =>
        `<button type="button" class="${afishaState.type === k ? "on" : ""}" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша событий", "Выберите событие и оформите билет онлайн.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg", "Интерьер пространства «Ворота»")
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
      if (!el) return;
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        const el2 = $("#event-list");
        if (!el2) return;
        el2.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        const el2 = $("#event-list");
        if (el2) el2.innerHTML = note(e.message, "error");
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
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}`)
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
      if (e.status === 404) {
        app.innerHTML = heading("Событие не найдено") + note(e.message, "error")
          + btn("#/afisha", "К афише");
      } else {
        app.innerHTML = heading("Не удалось загрузить событие")
          + note("Проверьте соединение и попробуйте ещё раз. " + e.message, "error")
          + `<button type="button" class="btn outline" onclick="location.reload()">Повторить</button>`;
      }
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id, guestToken) {
    try {
      const q = guestToken ? "?token=" + encodeURIComponent(guestToken) : "";
      const res = await api("/tickets/" + id + "/qr.png" + q);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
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
    const active = app.querySelector("form.stack:not([hidden]) input");
    if (active) active.focus();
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
            ${past.length ? past.map(t => ticketCard(t, { showQr: false })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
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
                      <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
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
        + note("Статус: " + lbl(ORDER_STATUS, o.status))
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks, { forceRubles: true })}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: queryToken })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}"${queryToken ? ` data-cancel-token="${esc(queryToken)}"` : ""}>Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    if (!id) {
      app.innerHTML = heading("Проверяем оплату")
        + note("Не указан номер заказа. Откройте заказ из личного кабинета или проверьте письмо с подтверждением.", "error")
        + btn("#/me", "В личный кабинет");
      return;
    }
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
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: guest })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + lbl(ORDER_STATUS, o.status), "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) {
          pollTimer = setTimeout(check, 2500);
        } else {
          el.innerHTML = note("Проверка приостановлена. Если оплата прошла, заказ появится в личном кабинете.")
            + btn("#/me", "Открыть личный кабинет")
            + (guest ? btn(`#/order/${id}?token=${encodeURIComponent(guest)}`, "Открыть заказ", "outline") : "");
        }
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
  // HISTORY (полный текст с vorotagallery.ru/about/history/)
  // ============================================================
  function historyPage() {
    const historyPhotos = [["Закхаймские ворота в Кёнигсберге","https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],["Старый вид ворот и защитного вала","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],["Ворота в городской застройке","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],["Закхаймские ворота на старой фотографии","https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],["Ворота в начале XX века","https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],["Ворота до восстановления","https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],["Входная арка ворот","https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],["Интерьер арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],["Открытие арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],["История Закхаймских ворот","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]];
    app.innerHTML = heading("История Закхаймских ворот", "Кёнигсберг и Калининград")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg", "Интерьер арт-пространства «Ворота»")
      + `<article class="page about-page">
        <p>История Закхаймских ворот и арт-пространства «Ворота» — от оборонительного сооружения Кёнигсберга до культурной площадки Калининграда.</p>
        <details open>
          <summary>Ранняя история</summary>
          <p>Закхаймские ворота на нынешнем месте появились ещё в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах вместо прежних деревянных ворот в ходе реконструкции вального кольца были возведены ворота в их сегодняшнем виде. До двадцатых годов XX века ворота являлись частью вала. Движение осуществлялось через створ, пока вал и часть оборонительных сооружений, примыкающих к воротам, не были демонтированы.</p>
          <p>На месте вала в тридцатые годы к воротам был пристроен жилой дом, ров перед воротами существенно засыпан, а вместо раздвижного моста через него сооружён обычный.</p>
          <p>При боевых действиях в 1945 году скатная кровля с черепичным покрытием была утрачена. Позднее исчезли орёл над входом и барельефы в медальонах на фасаде со стороны города.</p>
        </details>
        <details>
          <summary>Наше время</summary>
          <p>В советское и раннее постсоветское время ворота использовались нерегулярно: здесь размещались склад, магазин стройматериалов, гараж городского хозяйства и спортзал. Большую часть времени объект не эксплуатировался и захламлялся.</p>
          <p>В рамках подготовки к 750-летию города Закхаймские ворота были переданы в федеральную собственность. В 2006 году частично отреставрировали фасад и отремонтировали кровлю, а в 2007 году ворота поставили на государственный учёт как объект культурного наследия федерального значения.</p>
          <p>Несмотря на планы создать музей мер и весов, ворота пустовали до 2013 года — тогда они впервые открылись для горожан в обновлённом состоянии.</p>
        </details>
        <details>
          <summary>Создание арт-пространства</summary>
          <p>В 2012 году руководитель калининградской общественной организации фотохудожников Юрий Селивёрстов искал пространство для нового культурного развития. Организация фотохудожников заключила договор аренды Закхаймских ворот, началась общественная ревитализация пространства.</p>
          <p>К весне 2013 года команда завершила расчистку и подготовку помещений. Арт-пространство «Ворота» открыло двери для выставок и культурных мероприятий. В 2014 году в прилегающем сквере на благотворительные средства был устроен сад.</p>
          <p>К середине 2015 года благодаря внебюджетным ресурсам и усилиям калининградцев изменился внутренний облик ворот: появились окна и входная арка, отремонтировали полы, обустроили кафе, отопление и внутренние коммуникации.</p>
        </details>
        <details>
          <summary>Ворота без Юры</summary>
          <p>Летом 2015 года погибли Юрий Селивёрстов и Алексей Щагин. Проект продолжило сообщество, возникшее вокруг «Ворот». Управленческие функции взяли на себя независимые кураторы, взаимодействовавшие с новым руководством Союза фотохудожников.</p>
          <p>В конце 2016 года команда независимых кураторов покинула проект. В 2017 году вокруг аренды и дальнейшей судьбы пространства развернулся кризис: 5 июня арендодатель заменил замки и лишил организацию и горожан доступа в «Ворота». Сообщество собрало пожертвования и погасило задолженность, к разрешению конфликта подключились представители государства.</p>
        </details>
        <details>
          <summary>Перезагрузка после временного закрытия</summary>
          <p>Летом 2017 года была согласована передача «Ворот» из федеральной в областную собственность. Ключи вернулись организации фотохудожников в декабре, а вновь открыть двери для горожан удалось 10 февраля 2018 года.</p>
          <p>После оформления областной собственности и нового договора аренды «Ворота» продолжили выставочную и художественную деятельность и выросли в локальный культурный центр и центр арт-резиденций. В 2018 году здесь проходили сотни мероприятий, которые посетили тысячи людей.</p>
          <p>29 сентября 2025 года на общем собрании Союза фотохудожников была избрана новая команда управления: председатель правления Александр Матвеев, члены правления Геннадий Филиппович и Сергей Кондратенко. Началась новая веха в истории места.</p>
          <p>Продолжение следует…</p>
        </details>
        <h2 style="margin-top:32px">Фотографии из истории Ворот</h2>
        <div class="gal">${historyPhotos.map(x => `<figure><img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}"><figcaption>${esc(x[0])}</figcaption></figure>`).join("")}</div>
        <p style="margin-top:24px"><a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Оригинал истории на официальном сайте ↗</a></p>
      </article>`;
  }
  // ============================================================
  // CONTACTS
  // ============================================================
  function contactsPage() {
    const coords = "54.7167%2C20.5178";
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    const routeUrl = "https://yandex.ru/maps/?rtext=~" + coords + "&rtt=auto";
    app.innerHTML = heading("Как нас найти", "Контакты и маршрут до Закхаймских ворот.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg", "Выставочный зал «Ворота»")
      + `<div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span><a class="link" href="tel:+79114992682">+7 (911) 499-26-82</a></span></div>
          <div class="r"><b>E-mail</b><span><a class="link" href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></span></div>
        </div>
        <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
          <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
          <span>Открыть карту и построить маршрут ↗</span>
        </a>
        <div class="contacts-actions">
          <a class="btn" target="_blank" rel="noopener" href="${routeUrl}">Построить маршрут в Яндекс Картах</a>
          <a class="btn outline" target="_blank" rel="noopener" href="${mapUrl}">Открыть на карте</a>
        </div>
      </div>`;
  }

  // ============================================================
  // GALLERY
  // ============================================================
  const gallery = [
    ["Закхаймские ворота в Кёнигсберге", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],
    ["Старый вид ворот и защитного вала", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],
    ["Ворота в городской застройке", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],
    ["Закхаймские ворота на старой фотографии", "https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],
    ["Ворота в начале XX века", "https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],
    ["Ворота до восстановления", "https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],
    ["Входная арка ворот", "https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],
    ["Интерьер арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],
    ["Открытие арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],
    ["История Закхаймских ворот", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]
  ];

  function galleryPage() {
    app.innerHTML = heading("Фотографии пространства", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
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
                  <td>${esc(lbl(EVENT_STATUS, x.status))}</td>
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
                value="${esc(dateInputValue(e.date_start))}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(dateInputValue(e.date_end))}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Адрес</label><input name="address" value="${esc(e.address || "Калининград, ул. Литовский вал, 61")}"></div>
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
          </details>` : ""}
        <div id="admin-form-error" class="note" aria-live="polite"></div>`;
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
                <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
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
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(lbl(ORDER_STATUS, o.status))}</p>`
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
          <div id="admin-form-error" class="note" aria-live="polite"></div>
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
              <b>${esc(lbl(NOTIFY_CHANNEL, n.channel))}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(lbl(NOTIFY_STATUS, n.status))} · ${esc(date(n.created_at))}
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
  function syncActiveNav() {
    const nav = $("nav.main");
    if (!nav) return;
    const here = location.hash || "#/";
    let seg0 = here.replace(/^#\/?/, "").split("?")[0].split("/")[0];
    try { seg0 = decodeURIComponent(seg0); } catch { /* keep raw */ }
    const aliases = {
      event: "afisha",
      order: "me",
      checkout: "me",
      password: "me",
      visit: "contacts",
      about: "history"
    };
    const target = aliases[seg0] || seg0;
    $$("a", nav).forEach((a) => {
      if (a.getAttribute("href") === "#" + (target ? "/" + target : "/")) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
    const adminNavEl = $(".admin-nav");
    if (adminNavEl) {
      const full = here.replace(/^#\/?/, "");
      $$("a", adminNavEl).forEach((a) => {
        const href = a.getAttribute("href") || "";
        const same = full === href.replace(/^#\/?/, "") ||
          (href === "#/admin" && (full === "" || full === "/" || full === "admin"));
        if (same) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    }
  }

  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");
    const burger = $("#burger");
    if (burger) burger.setAttribute("aria-expanded", "false");
    syncActiveNav();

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
    if (seg[0] === "history") return historyPage();
    if (seg[0] === "contacts") return contactsPage();

    const pages = {
      organizatoram: "Организаторам",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  const HANDLED_FORMS = new Set([
    "order-form", "login-form", "register-form", "forgot-form",
    "reset-form", "profile-form", "checkin-form",
    "event-admin-form", "media-form", "ticket-type-form"
  ]);

  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    const formId = f.getAttribute("id");
    if (!formId || !HANDLED_FORMS.has(formId)) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#admin-form-error") || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (formId === "order-form") {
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

      if (formId === "login-form" || formId === "register-form") {
        const isLogin = formId === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        const back = sessionStorage.getItem("vorota_post_login");
        sessionStorage.removeItem("vorota_post_login");
        location.hash = "#" + (back || "/afisha");
        return;
      }

      if (formId === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (formId === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (formId === "profile-form") {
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

      if (formId === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(lbl(TICKET_STATUS, t.status))}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (formId === "event-admin-form") {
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
          let iso;
          if (ru) {
            iso = `${ru[3]}-${ru[2]}-${ru[1]}T${(ru[4] || "12").padStart(2, "0")}:${(ru[5] || "00").padStart(2, "0")}:00+02:00`;
          } else {
            iso = v;
          }
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        if (!coverUrl && !id) {
          coverUrl = "https://picsum.photos/seed/vorota-event/1200/800";
        }
        const slug = d.get("slug") || slugify(d.get("title")) || ("event-" + Date.now());
        const body = {
          title: d.get("title"),
          slug,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          address: d.get("address") || "Калининград, ул. Литовский вал, 61",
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

      if (formId === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks") || 0),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit") || 1)
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (formId === "media-form") {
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
      f.dataset.submitting = "0";
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") {
      const nav = $("nav.main");
      const open = nav?.classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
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
      if (el.dataset.qr) { await showQr(el.dataset.qr, el.dataset.qrToken || null); return; }
      if (el.dataset.cancel) {
        if (!confirm("Отменить заказ? Билеты будут аннулированы.")) return;
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const token = el.dataset.cancelToken
          || (guest && String(guest.id) === String(el.dataset.cancel) ? guest.token : "");
        const suffix = token ? "?token=" + encodeURIComponent(token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        const question = action === "delete"
          ? "Архивировать событие? Оно исчезнет из афиши."
          : action === "publish"
            ? "Опубликовать событие в афише?"
            : "Снять событие с публикации?";
        if (!confirm(question)) return;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        if (!confirm("Удалить тип билета?")) return;
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        if (!confirm("Оформить возврат по заказу?")) return;
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        if (!confirm("Удалить файл из медиатеки?")) return;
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
    if (el.matches("[data-date-picker]") && el.value) {
      const wrap = el.closest(".date-entry");
      const target = wrap?.querySelector('input[type="text"]')
        || document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target) {
        const [y, m, d] = el.value.split("-");
        const timeMatch = target.value.match(/(\d{2}):(\d{2})/);
        const time = timeMatch ? [timeMatch[1], timeMatch[2]] : ["12", "00"];
        target.value = `${d}.${m}.${y} ${time[0]}:${time[1]}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  let lbReturnFocus = null;
  function closeLightbox() {
    if (!lb) return;
    lb.classList.remove("on");
    const back = lbReturnFocus;
    lbReturnFocus = null;
    if (back && typeof back.focus === "function") back.focus();
  }
  function openLightbox() {
    if (!lb) return;
    lbReturnFocus = document.activeElement;
    lb.classList.add("on");
    lb.focus();
  }
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) closeLightbox();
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
        openLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.classList.contains("on")) return;
      if (e.key === "Escape") { closeLightbox(); return; }
      if (e.key === "Tab") {
        const focusable = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', lb);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === lb)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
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
})();"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  if (location.protocol === "https:" && API.startsWith("http://")) {
    console.error(
      "[vorota] API base is http:// on an https page — all requests will be blocked. " +
      "Configure an HTTPS API URL via localStorage['vorota_api_url'] or update DEFAULT_API."
    );
  }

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

  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  const slugify = (value) => String(value ?? "")
    .toLowerCase()
    .split("")
    .map(ch => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const money = (n, opts = {}) => {
    if (n == null) return "Цена уточняется";
    if (n === 0 && !opts.forceRubles) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" })
      .format(Math.round(n) / 100);
  };

  const dateInputValue = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
      timeZone: "Europe/Kaliningrad"
    }).format(d).replace(",", "");
  };

  const date = (v) => {
    if (!v) return "Дата уточняется";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "Дата уточняется";
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
    }).format(d);
  };

  const image = (v) => {
    if (!v) return "";
    if (/^(https?:|data:|\/\/)/i.test(v)) return v;
    return ORIGIN + (v.startsWith("/") ? "" : "/") + v;
  };
  const list = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.items)) return d.items;
    if (Array.isArray(d.results)) return d.results;
    if (Array.isArray(d.data)) return d.data;
    return [];
  };

  // ============================================================
  // STATUS LABELS
  // ============================================================
  const ORDER_STATUS = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    canceled: "Отменён",
    expired: "Истёк",
    refunded: "Возвращён"
  };
  const TICKET_STATUS = {
    issued: "Выпущен",
    used: "Использован",
    canceled: "Отменён"
  };
  const EVENT_STATUS = {
    draft: "Черновик",
    published: "Опубликовано",
    archived: "В архиве"
  };
  const NOTIFY_STATUS = {
    sent: "Отправлено",
    failed: "Ошибка",
    logged: "Записано в журнал"
  };
  const NOTIFY_CHANNEL = { email: "E-mail", telegram: "Telegram" };

  const lbl = (map, v) => map[v] || v || "—";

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
  let refreshPromise = null;
  async function refreshTokensOnce() {
    if (refreshPromise) return refreshPromise;
    const rt = getRefresh();
    if (!rt) return Promise.reject(new Error("no refresh token"));
    refreshPromise = fetch(API + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt })
    }).then(async (rr) => {
      if (!rr.ok) throw new Error("refresh failed");
      const pair = await rr.json();
      setTokens(pair.access_token, pair.refresh_token);
      return pair;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    const PUBLIC_PATHS = /^\/(events|pages|public\/|auth\/)/;
    if (access && !PUBLIC_PATHS.test(path)) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    const hasGuestToken = /[?&]token=/.test(path);
    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken && getRefresh()) {
      try {
        const pair = await refreshTokensOnce();
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } catch {
        clearTokens();
      }
    }

    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken) {
      clearTokens();
      const here = location.hash.slice(1) || "/";
      if (!here.startsWith("/me") && !here.startsWith("/password/")) {
        sessionStorage.setItem("vorota_post_login", here);
        location.hash = "#/me";
        toast("Сессия истекла. Войдите заново.", "err");
      }
      throw new Error("Требуется вход в систему.");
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
    if (redirect) {
      if (location.hash === "#/me") render();
      else location.hash = "#/me";
    }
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
    const s = String(href || "");
    const safe = /^https?:\/\//i.test(s) || s.startsWith("#/") || s.startsWith("/") ? s : "#";
    return `<a class="btn ${cls}" href="${esc(safe)}">${esc(label)}</a>`;
  }

  function externalLink(l) {
    const s = String(l.url || "");
    const safe = /^https?:\/\//i.test(s) ? s : "#";
    return `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">${esc(l.platform)} ↗</a>`;
  }

  function tableWrap(inner) {
    return `<div class="table-wrap">${inner}</div>`;
  }

  // Уникальный баннер для каждой страницы
  function pageBanner(url, alt) {
    return `<figure class="page-banner"><img loading="lazy" src="${esc(url)}" alt="${esc(alt)}"></figure>`;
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
    const price = e.is_free ? "Бесплатно"
      : (e.min_price_kopecks == null ? "Цена уточняется"
         : (e.min_price_kopecks === 0 ? "от 0 ₽" : money(e.min_price_kopecks)));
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
    const canShowQr = !!getAccess();
    const qrBlock = opts.showQr && t.id && canShowQr
      ? `<button type="button" class="btn small outline" data-qr="${t.id}"${opts.guestToken ? ` data-qr-token="${esc(opts.guestToken)}"` : ""}>Показать QR</button><div id="qr-${t.id}"></div>`
      : (opts.showQr && opts.guestToken && t.id
          ? `<p class="note">QR-код билета отправлен на e-mail покупателя. Покажите его из письма или откройте публичную страницу билета.</p>`
          : "");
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
        <p>Статус: ${esc(lbl(TICKET_STATUS, t.status))}</p>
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
  // HERO (Главная)
  // ============================================================
  function hero() {
    return `
      <section class="hero">
        <div class="bg" style="background-image:url('https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg')"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/contacts", "Как нас найти", "woutline")}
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
    const typeButtons = '<button type="button" class="' + (afishaState.type === "" ? "on" : "") + '" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) =>
        `<button type="button" class="${afishaState.type === k ? "on" : ""}" data-type="${k}">${v}</button>`).join("");

    app.innerHTML = heading("Афиша", "Выберите событие и оформите билет онлайн.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg", "Интерьер пространства «Ворота»")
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
      if (!el) return;
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        const el2 = $("#event-list");
        if (!el2) return;
        el2.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        const el2 = $("#event-list");
        if (el2) el2.innerHTML = note(e.message, "error");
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
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}`)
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
      if (e.status === 404) {
        app.innerHTML = heading("Событие не найдено") + note(e.message, "error")
          + btn("#/afisha", "К афише");
      } else {
        app.innerHTML = heading("Не удалось загрузить событие")
          + note("Проверьте соединение и попробуйте ещё раз. " + e.message, "error")
          + `<button type="button" class="btn outline" onclick="location.reload()">Повторить</button>`;
      }
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id, guestToken) {
    try {
      const q = guestToken ? "?token=" + encodeURIComponent(guestToken) : "";
      const res = await api("/tickets/" + id + "/qr.png" + q);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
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
    const active = app.querySelector("form.stack:not([hidden]) input");
    if (active) active.focus();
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
            ${past.length ? past.map(t => ticketCard(t, { showQr: false })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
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
                      <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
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
        + note("Статус: " + lbl(ORDER_STATUS, o.status))
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks, { forceRubles: true })}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: queryToken })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}"${queryToken ? ` data-cancel-token="${esc(queryToken)}"` : ""}>Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    if (!id) {
      app.innerHTML = heading("Проверяем оплату")
        + note("Не указан номер заказа. Откройте заказ из личного кабинета или проверьте письмо с подтверждением.", "error")
        + btn("#/me", "В личный кабинет");
      return;
    }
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
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: guest })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + lbl(ORDER_STATUS, o.status), "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) {
          pollTimer = setTimeout(check, 2500);
        } else {
          el.innerHTML = note("Проверка приостановлена. Если оплата прошла, заказ появится в личном кабинете.")
            + btn("#/me", "Открыть личный кабинет")
            + (guest ? btn(`#/order/${id}?token=${encodeURIComponent(guest)}`, "Открыть заказ", "outline") : "");
        }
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
  // HISTORY (полный текст с vorotagallery.ru/about/history/)
  // ============================================================
  function historyPage() {
    const historyPhotos = [["Закхаймские ворота в Кёнигсберге","https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],["Старый вид ворот и защитного вала","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],["Ворота в городской застройке","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],["Закхаймские ворота на старой фотографии","https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],["Ворота в начале XX века","https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],["Ворота до восстановления","https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],["Входная арка ворот","https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],["Интерьер арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],["Открытие арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],["История Закхаймских ворот","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]];
    app.innerHTML = heading("История Закхаймских ворот", "Кёнигсберг и Калининград")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg", "Интерьер арт-пространства «Ворота»")
      + `<article class="page about-page">
        <p>История Закхаймских ворот и арт-пространства «Ворота» — от оборонительного сооружения Кёнигсберга до культурной площадки Калининграда.</p>
        <details open>
          <summary>Ранняя история</summary>
          <p>Закхаймские ворота на нынешнем месте появились ещё в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах вместо прежних деревянных ворот в ходе реконструкции вального кольца были возведены ворота в их сегодняшнем виде. До двадцатых годов XX века ворота являлись частью вала. Движение осуществлялось через створ, пока вал и часть оборонительных сооружений, примыкающих к воротам, не были демонтированы.</p>
          <p>На месте вала в тридцатые годы к воротам был пристроен жилой дом, ров перед воротами существенно засыпан, а вместо раздвижного моста через него сооружён обычный.</p>
          <p>При боевых действиях в 1945 году скатная кровля с черепичным покрытием была утрачена. Позднее исчезли орёл над входом и барельефы в медальонах на фасаде со стороны города.</p>
        </details>
        <details>
          <summary>Наше время</summary>
          <p>В советское и раннее постсоветское время ворота использовались нерегулярно: здесь размещались склад, магазин стройматериалов, гараж городского хозяйства и спортзал. Большую часть времени объект не эксплуатировался и захламлялся.</p>
          <p>В рамках подготовки к 750-летию города Закхаймские ворота были переданы в федеральную собственность. В 2006 году частично отреставрировали фасад и отремонтировали кровлю, а в 2007 году ворота поставили на государственный учёт как объект культурного наследия федерального значения.</p>
          <p>Несмотря на планы создать музей мер и весов, ворота пустовали до 2013 года — тогда они впервые открылись для горожан в обновлённом состоянии.</p>
        </details>
        <details>
          <summary>Создание арт-пространства</summary>
          <p>В 2012 году руководитель калининградской общественной организации фотохудожников Юрий Селивёрстов искал пространство для нового культурного развития. Организация фотохудожников заключила договор аренды Закхаймских ворот, началась общественная ревитализация пространства.</p>
          <p>К весне 2013 года команда завершила расчистку и подготовку помещений. Арт-пространство «Ворота» открыло двери для выставок и культурных мероприятий. В 2014 году в прилегающем сквере на благотворительные средства был устроен сад.</p>
          <p>К середине 2015 года благодаря внебюджетным ресурсам и усилиям калининградцев изменился внутренний облик ворот: появились окна и входная арка, отремонтировали полы, обустроили кафе, отопление и внутренние коммуникации.</p>
        </details>
        <details>
          <summary>Ворота без Юры</summary>
          <p>Летом 2015 года погибли Юрий Селивёрстов и Алексей Щагин. Проект продолжило сообщество, возникшее вокруг «Ворот». Управленческие функции взяли на себя независимые кураторы, взаимодействовавшие с новым руководством Союза фотохудожников.</p>
          <p>В конце 2016 года команда независимых кураторов покинула проект. В 2017 году вокруг аренды и дальнейшей судьбы пространства развернулся кризис: 5 июня арендодатель заменил замки и лишил организацию и горожан доступа в «Ворота». Сообщество собрало пожертвования и погасило задолженность, к разрешению конфликта подключились представители государства.</p>
        </details>
        <details>
          <summary>Перезагрузка после временного закрытия</summary>
          <p>Летом 2017 года была согласована передача «Ворот» из федеральной в областную собственность. Ключи вернулись организации фотохудожников в декабре, а вновь открыть двери для горожан удалось 10 февраля 2018 года.</p>
          <p>После оформления областной собственности и нового договора аренды «Ворота» продолжили выставочную и художественную деятельность и выросли в локальный культурный центр и центр арт-резиденций. В 2018 году здесь проходили сотни мероприятий, которые посетили тысячи людей.</p>
          <p>29 сентября 2025 года на общем собрании Союза фотохудожников была избрана новая команда управления: председатель правления Александр Матвеев, члены правления Геннадий Филиппович и Сергей Кондратенко. Началась новая веха в истории места.</p>
          <p>Продолжение следует…</p>
        </details>
        <h2 style="margin-top:32px">Фотографии из истории Ворот</h2>
        <div class="gal">${historyPhotos.map(x => `<figure><img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}"><figcaption>${esc(x[0])}</figcaption></figure>`).join("")}</div>
        <p style="margin-top:24px"><a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Оригинал истории на официальном сайте ↗</a></p>
      </article>`;
  }
  // ============================================================
  // CONTACTS
  // ============================================================
  function contactsPage() {
    const coords = "54.7167%2C20.5178";
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    const routeUrl = "https://yandex.ru/maps/?rtext=~" + coords + "&rtt=auto";
    app.innerHTML = heading("Контакты", "Как нас найти и как с нами связаться.")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg", "Выставочный зал «Ворота»")
      + `<div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span><a class="link" href="tel:+79114992682">+7 (911) 499-26-82</a></span></div>
          <div class="r"><b>E-mail</b><span><a class="link" href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></span></div>
        </div>
        <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
          <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
          <span>Открыть карту и построить маршрут ↗</span>
        </a>
        <div class="contacts-actions">
          <a class="btn" target="_blank" rel="noopener" href="${routeUrl}">Построить маршрут в Яндекс Картах</a>
          <a class="btn outline" target="_blank" rel="noopener" href="${mapUrl}">Открыть на карте</a>
        </div>
      </div>`;
  }

  // ============================================================
  // GALLERY
  // ============================================================
  const gallery = [
    ["Закхаймские ворота в Кёнигсберге", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],
    ["Старый вид ворот и защитного вала", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],
    ["Ворота в городской застройке", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],
    ["Закхаймские ворота на старой фотографии", "https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],
    ["Ворота в начале XX века", "https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],
    ["Ворота до восстановления", "https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],
    ["Входная арка ворот", "https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],
    ["Интерьер арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],
    ["Открытие арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],
    ["История Закхаймских ворот", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]
  ];

  function galleryPage() {
    app.innerHTML = heading("Галерея", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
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
                  <td>${esc(lbl(EVENT_STATUS, x.status))}</td>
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
                value="${esc(dateInputValue(e.date_start))}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(dateInputValue(e.date_end))}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Адрес</label><input name="address" value="${esc(e.address || "Калининград, ул. Литовский вал, 61")}"></div>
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
          </details>` : ""}
        <div id="admin-form-error" class="note" aria-live="polite"></div>`;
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
                <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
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
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(lbl(ORDER_STATUS, o.status))}</p>`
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
          <div id="admin-form-error" class="note" aria-live="polite"></div>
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
              <b>${esc(lbl(NOTIFY_CHANNEL, n.channel))}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(lbl(NOTIFY_STATUS, n.status))} · ${esc(date(n.created_at))}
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
  function syncActiveNav() {
    const nav = $("nav.main");
    if (!nav) return;
    const here = location.hash || "#/";
    let seg0 = here.replace(/^#\/?/, "").split("?")[0].split("/")[0];
    try { seg0 = decodeURIComponent(seg0); } catch { /* keep raw */ }
    const aliases = {
      event: "afisha",
      order: "me",
      checkout: "me",
      password: "me",
      visit: "contacts",
      about: "history"
    };
    const target = aliases[seg0] || seg0;
    $$("a", nav).forEach((a) => {
      if (a.getAttribute("href") === "#" + (target ? "/" + target : "/")) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
    const adminNavEl = $(".admin-nav");
    if (adminNavEl) {
      const full = here.replace(/^#\/?/, "");
      $$("a", adminNavEl).forEach((a) => {
        const href = a.getAttribute("href") || "";
        const same = full === href.replace(/^#\/?/, "") ||
          (href === "#/admin" && (full === "" || full === "/" || full === "admin"));
        if (same) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    }
  }

  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");
    const burger = $("#burger");
    if (burger) burger.setAttribute("aria-expanded", "false");
    syncActiveNav();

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
    if (seg[0] === "history") return historyPage();
    if (seg[0] === "contacts") return contactsPage();

    const pages = {
      organizatoram: "Организаторам",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  const HANDLED_FORMS = new Set([
    "order-form", "login-form", "register-form", "forgot-form",
    "reset-form", "profile-form", "checkin-form",
    "event-admin-form", "media-form", "ticket-type-form"
  ]);

  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    const formId = f.getAttribute("id");
    if (!formId || !HANDLED_FORMS.has(formId)) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#admin-form-error") || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (formId === "order-form") {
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

      if (formId === "login-form" || formId === "register-form") {
        const isLogin = formId === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        const back = sessionStorage.getItem("vorota_post_login");
        sessionStorage.removeItem("vorota_post_login");
        location.hash = "#" + (back || "/afisha");
        return;
      }

      if (formId === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (formId === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (formId === "profile-form") {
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

      if (formId === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(lbl(TICKET_STATUS, t.status))}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (formId === "event-admin-form") {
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
          let iso;
          if (ru) {
            iso = `${ru[3]}-${ru[2]}-${ru[1]}T${(ru[4] || "12").padStart(2, "0")}:${(ru[5] || "00").padStart(2, "0")}:00+02:00`;
          } else {
            iso = v;
          }
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        if (!coverUrl && !id) {
          coverUrl = "https://picsum.photos/seed/vorota-event/1200/800";
        }
        const slug = d.get("slug") || slugify(d.get("title")) || ("event-" + Date.now());
        const body = {
          title: d.get("title"),
          slug,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          address: d.get("address") || "Калининград, ул. Литовский вал, 61",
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

      if (formId === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks") || 0),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit") || 1)
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (formId === "media-form") {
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
      f.dataset.submitting = "0";
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") {
      const nav = $("nav.main");
      const open = nav?.classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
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
      if (el.dataset.qr) { await showQr(el.dataset.qr, el.dataset.qrToken || null); return; }
      if (el.dataset.cancel) {
        if (!confirm("Отменить заказ? Билеты будут аннулированы.")) return;
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const token = el.dataset.cancelToken
          || (guest && String(guest.id) === String(el.dataset.cancel) ? guest.token : "");
        const suffix = token ? "?token=" + encodeURIComponent(token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        const question = action === "delete"
          ? "Архивировать событие? Оно исчезнет из афиши."
          : action === "publish"
            ? "Опубликовать событие в афише?"
            : "Снять событие с публикации?";
        if (!confirm(question)) return;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        if (!confirm("Удалить тип билета?")) return;
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        if (!confirm("Оформить возврат по заказу?")) return;
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        if (!confirm("Удалить файл из медиатеки?")) return;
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
    if (el.matches("[data-date-picker]") && el.value) {
      const wrap = el.closest(".date-entry");
      const target = wrap?.querySelector('input[type="text"]')
        || document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target) {
        const [y, m, d] = el.value.split("-");
        const timeMatch = target.value.match(/(\d{2}):(\d{2})/);
        const time = timeMatch ? [timeMatch[1], timeMatch[2]] : ["12", "00"];
        target.value = `${d}.${m}.${y} ${time[0]}:${time[1]}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  let lbReturnFocus = null;
  function closeLightbox() {
    if (!lb) return;
    lb.classList.remove("on");
    const back = lbReturnFocus;
    lbReturnFocus = null;
    if (back && typeof back.focus === "function") back.focus();
  }
  function openLightbox() {
    if (!lb) return;
    lbReturnFocus = document.activeElement;
    lb.classList.add("on");
    lb.focus();
  }
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) closeLightbox();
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
        openLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.classList.contains("on")) return;
      if (e.key === "Escape") { closeLightbox(); return; }
      if (e.key === "Tab") {
        const focusable = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', lb);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === lb)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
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
})();"use strict";
(() => {
  // ============================================================
  // CONFIG
  // ============================================================
  const DEFAULT_API = "http://94.232.42.161:8000/api/v1";
  const API = (localStorage.getItem("vorota_api_url") || DEFAULT_API).replace(/\/+$/, "");
  const ORIGIN = API.replace(/\/api\/v1$/, "");

  if (location.protocol === "https:" && API.startsWith("http://")) {
    console.error(
      "[vorota] API base is http:// on an https page — all requests will be blocked. " +
      "Configure an HTTPS API URL via localStorage['vorota_api_url'] or update DEFAULT_API."
    );
  }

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

  // Cyrillic -> Latin transliteration for generating URL-safe slugs.
  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh",
    щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  const slugify = (value) => String(value ?? "")
    .toLowerCase()
    .split("")
    .map(ch => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const money = (n, opts = {}) => {
    if (n == null) return "Цена уточняется";
    if (n === 0 && !opts.forceRubles) return "Бесплатно";
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" })
      .format(Math.round(n) / 100);
  };

  // "дд.мм.гггг чч:мм" in the event timezone, for admin date text inputs.
  const dateInputValue = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
      timeZone: "Europe/Kaliningrad"
    }).format(d).replace(",", "");
  };

  const date = (v) => {
    if (!v) return "Дата уточняется";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "Дата уточняется";
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long", timeStyle: "short", timeZone: "Europe/Kaliningrad"
    }).format(d);
  };

  const image = (v) => {
    if (!v) return "";
    if (/^(https?:|data:|\/\/)/i.test(v)) return v;
    return ORIGIN + (v.startsWith("/") ? "" : "/") + v;
  };
  const list = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.items)) return d.items;
    if (Array.isArray(d.results)) return d.results;
    if (Array.isArray(d.data)) return d.data;
    return [];
  };

  // ============================================================
  // STATUS LABELS
  // ============================================================
  const ORDER_STATUS = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    canceled: "Отменён",
    expired: "Истёк",
    refunded: "Возвращён"
  };
  const TICKET_STATUS = {
    issued: "Выпущен",
    used: "Использован",
    canceled: "Отменён"
  };
  const EVENT_STATUS = {
    draft: "Черновик",
    published: "Опубликовано",
    archived: "В архиве"
  };
  const NOTIFY_STATUS = {
    sent: "Отправлено",
    failed: "Ошибка",
    logged: "Записано в журнал"
  };
  const NOTIFY_CHANNEL = { email: "E-mail", telegram: "Telegram" };

  const lbl = (map, v) => map[v] || v || "—";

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
  let refreshPromise = null;
  async function refreshTokensOnce() {
    if (refreshPromise) return refreshPromise;
    const rt = getRefresh();
    if (!rt) return Promise.reject(new Error("no refresh token"));
    refreshPromise = fetch(API + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt })
    }).then(async (rr) => {
      if (!rr.ok) throw new Error("refresh failed");
      const pair = await rr.json();
      setTokens(pair.access_token, pair.refresh_token);
      return pair;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const access = getAccess();
    const PUBLIC_PATHS = /^\/(events|pages|public\/|auth\/)/;
    if (access && !PUBLIC_PATHS.test(path)) headers.set("Authorization", `Bearer ${access}`);

    let res = await fetch(API + path, { ...options, headers });

    const hasGuestToken = /[?&]token=/.test(path);
    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken && getRefresh()) {
      try {
        const pair = await refreshTokensOnce();
        headers.set("Authorization", `Bearer ${pair.access_token}`);
        res = await fetch(API + path, { ...options, headers });
      } catch {
        clearTokens();
      }
    }

    if (res.status === 401 && !path.startsWith("/auth/") && !hasGuestToken) {
      clearTokens();
      const here = location.hash.slice(1) || "/";
      if (!here.startsWith("/me") && !here.startsWith("/password/")) {
        sessionStorage.setItem("vorota_post_login", here);
        location.hash = "#/me";
        toast("Сессия истекла. Войдите заново.", "err");
      }
      throw new Error("Требуется вход в систему.");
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
    if (redirect) {
      if (location.hash === "#/me") render();
      else location.hash = "#/me";
    }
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
    const s = String(href || "");
    const safe = /^https?:\/\//i.test(s) || s.startsWith("#/") || s.startsWith("/") ? s : "#";
    return `<a class="btn ${cls}" href="${esc(safe)}">${esc(label)}</a>`;
  }

  function externalLink(l) {
    const s = String(l.url || "");
    const safe = /^https?:\/\//i.test(s) ? s : "#";
    return `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">${esc(l.platform)} ↗</a>`;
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
    const price = e.is_free ? "Бесплатно"
      : (e.min_price_kopecks == null ? "Цена уточняется"
         : (e.min_price_kopecks === 0 ? "от 0 ₽" : money(e.min_price_kopecks)));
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
    const canShowQr = !!getAccess();
    const qrBlock = opts.showQr && t.id && canShowQr
      ? `<button type="button" class="btn small outline" data-qr="${t.id}"${opts.guestToken ? ` data-qr-token="${esc(opts.guestToken)}"` : ""}>Показать QR</button><div id="qr-${t.id}"></div>`
      : (opts.showQr && opts.guestToken && t.id
          ? `<p class="note">QR-код билета отправлен на e-mail покупателя. Покажите его из письма или откройте публичную страницу билета.</p>`
          : "");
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
        <p>Статус: ${esc(lbl(TICKET_STATUS, t.status))}</p>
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
        <div class="bg" style="background-image:url('https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg')"></div>
        <div class="in">
          <div class="kick">Калининград · с 2013 года</div>
          <h1>Место, где <span>искусство</span> встречается с городом</h1>
          <p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p>
          <div class="cta">
            ${btn("#/afisha", "Смотреть афишу")}
            ${btn("#/contacts", "Как нас найти", "woutline")}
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
    const typeButtons = '<button type="button" class="' + (afishaState.type === "" ? "on" : "") + '" data-type="">Все</button>'
      + Object.entries(TYPES).map(([k, v]) =>
        `<button type="button" class="${afishaState.type === k ? "on" : ""}" data-type="${k}">${v}</button>`).join("");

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
      if (!el) return;
      el.innerHTML = `<p class="note">Загрузка…</p>`;
      try {
        const es = await events(afishaState);
        const el2 = $("#event-list");
        if (!el2) return;
        el2.innerHTML = es.length ? es.map(eventCard).join("") : `<p class="note">Событий не найдено.</p>`;
      } catch (e) {
        const el2 = $("#event-list");
        if (el2) el2.innerHTML = note(e.message, "error");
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
            ? `<details><summary>Купить на других площадках</summary>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}</details>`
            : `<h2>Купить на других площадках</h2>${links.map(l => `<p>${externalLink(l)}</p>`).join("")}`)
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
      if (e.status === 404) {
        app.innerHTML = heading("Событие не найдено") + note(e.message, "error")
          + btn("#/afisha", "К афише");
      } else {
        app.innerHTML = heading("Не удалось загрузить событие")
          + note("Проверьте соединение и попробуйте ещё раз. " + e.message, "error")
          + `<button type="button" class="btn outline" onclick="location.reload()">Повторить</button>`;
      }
    }
  }

  // ============================================================
  // QR
  // ============================================================
  async function showQr(id, guestToken) {
    try {
      const q = guestToken ? "?token=" + encodeURIComponent(guestToken) : "";
      const res = await api("/tickets/" + id + "/qr.png" + q);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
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
    // Focus first visible field
    const active = app.querySelector("form.stack:not([hidden]) input");
    if (active) active.focus();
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
            ${past.length ? past.map(t => ticketCard(t, { showQr: false })).join("") : `<p class="note">Нет прошедших билетов.</p>`}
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
                      <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
                      <td>
                        <a class="link" href="#/order/${o.id}">Открыть</a>
                        ${o.status === "pending" ? ` · <button type="button" class="link" data-cancel="${o.id}">Отменить</button>` : ""}
                      </td>
                    </tr>`).join("")}
                </tbody>
              </table>`) : `<p class="note">Заказов пока нет.</p>`}
          </details>`;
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
        + note("Статус: " + lbl(ORDER_STATUS, o.status))
        + (o.items || []).map(x => `<p>${esc(x.name)} × ${x.quantity} — ${money(x.price_kopecks)}</p>`).join("")
        + `<p><b>Итого: ${money(o.total_kopecks, { forceRubles: true })}</b></p>`
        + (o.status === "pending" && o.confirmation_url ? btn(o.confirmation_url, "Перейти к оплате") : "")
        + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: queryToken })).join("")
        + (o.status === "pending" ? ` <button type="button" class="btn outline" data-cancel="${o.id}"${queryToken ? ` data-cancel-token="${esc(queryToken)}"` : ""}>Отменить заказ</button>` : "");
    } catch (e) {
      app.innerHTML = heading("Заказ") + note(e.message, "error");
    }
  }

  // ============================================================
  // CHECKOUT RESULT (polling)
  // ============================================================
  async function checkoutResult(id, guest) {
    stopPolling();
    if (!id) {
      app.innerHTML = heading("Проверяем оплату")
        + note("Не указан номер заказа. Откройте заказ из личного кабинета или проверьте письмо с подтверждением.", "error")
        + btn("#/me", "В личный кабинет");
      return;
    }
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
            + (o.tickets || []).map(t => ticketCard(t, { showQr: true, guestToken: guest })).join("");
          stopPolling();
          return;
        }
        if (["canceled", "expired", "refunded"].includes(o.status)) {
          el.innerHTML = note("Статус заказа: " + lbl(ORDER_STATUS, o.status), "error");
          stopPolling();
          return;
        }
        el.innerHTML = note("Заказ ожидает оплаты. Проверяем ещё раз…");
        if (attempts++ < 60) {
          pollTimer = setTimeout(check, 2500);
        } else {
          el.innerHTML = note("Проверка приостановлена. Если оплата прошла, заказ появится в личном кабинете.")
            + btn("#/me", "Открыть личный кабинет")
            + (guest ? btn(`#/order/${id}?token=${encodeURIComponent(guest)}`, "Открыть заказ", "outline") : "");
        }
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
  // HISTORY
  // ============================================================
  function historyPage() {
    const historyPhotos = [["Закхаймские ворота в Кёнигсберге","https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],["Старый вид ворот и защитного вала","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],["Ворота в городской застройке","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],["Закхаймские ворота на старой фотографии","https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],["Ворота в начале XX века","https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],["Ворота до восстановления","https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],["Входная арка ворот","https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],["Интерьер арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],["Открытие арт-пространства","https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],["История Закхаймских ворот","https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]];
    app.innerHTML = heading("История Закхаймских ворот", "Кёнигсберг и Калининград")
      + pageBanner("https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg", "Интерьер арт-пространства «Ворота»")
      + `<article class="page about-page">
        <p>История Закхаймских ворот и арт-пространства «Ворота» — от оборонительного сооружения Кёнигсберга до культурной площадки Калининграда.</p>
        <details open>
          <summary>Ранняя история</summary>
          <p>Закхаймские ворота на нынешнем месте появились ещё в XVII веке при сооружении защитного вала вокруг Кёнигсберга. В 1848–1853 годах вместо прежних деревянных ворот в ходе реконструкции вального кольца были возведены ворота в их сегодняшнем виде. До двадцатых годов XX века ворота являлись частью вала. Движение осуществлялось через створ, пока вал и часть оборонительных сооружений, примыкающих к воротам, не были демонтированы.</p>
          <p>На месте вала в тридцатые годы к воротам был пристроен жилой дом, ров перед воротами существенно засыпан, а вместо раздвижного моста через него сооружён обычный.</p>
          <p>При боевых действиях в 1945 году скатная кровля с черепичным покрытием была утрачена. Позднее исчезли орёл над входом и барельефы в медальонах на фасаде со стороны города.</p>
        </details>
        <details>
          <summary>Наше время</summary>
          <p>В советское и раннее постсоветское время ворота использовались нерегулярно: здесь размещались склад, магазин стройматериалов, гараж городского хозяйства и спортзал. Большую часть времени объект не эксплуатировался и захламлялся.</p>
          <p>В рамках подготовки к 750-летию города Закхаймские ворота были переданы в федеральную собственность. В 2006 году частично отреставрировали фасад и отремонтировали кровлю, а в 2007 году ворота поставили на государственный учёт как объект культурного наследия федерального значения.</p>
          <p>Несмотря на планы создать музей мер и весов, ворота пустовали до 2013 года — тогда они впервые открылись для горожан в обновлённом состоянии.</p>
        </details>
        <details>
          <summary>Создание арт-пространства</summary>
          <p>В 2012 году руководитель калининградской общественной организации фотохудожников Юрий Селивёрстов искал пространство для нового культурного развития. Организация фотохудожников заключила договор аренды Закхаймских ворот, началась общественная ревитализация пространства.</p>
          <p>К весне 2013 года команда завершила расчистку и подготовку помещений. Арт-пространство «Ворота» открыло двери для выставок и культурных мероприятий. В 2014 году в прилегающем сквере на благотворительные средства был устроен сад.</p>
          <p>К середине 2015 года благодаря внебюджетным ресурсам и усилиям калининградцев изменился внутренний облик ворот: появились окна и входная арка, отремонтировали полы, обустроили кафе, отопление и внутренние коммуникации.</p>
        </details>
        <details>
          <summary>Ворота без Юры</summary>
          <p>Летом 2015 года погибли Юрий Селивёрстов и Алексей Щагин. Проект продолжило сообщество, возникшее вокруг «Ворот». Управленческие функции взяли на себя независимые кураторы, взаимодействовавшие с новым руководством Союза фотохудожников.</p>
          <p>В конце 2016 года команда независимых кураторов покинула проект. В 2017 году вокруг аренды и дальнейшей судьбы пространства развернулся кризис: 5 июня арендодатель заменил замки и лишил организацию и горожан доступа в «Ворота». Сообщество собрало пожертвования и погасило задолженность, к разрешению конфликта подключились представители государства.</p>
        </details>
        <details>
          <summary>Перезагрузка после временного закрытия</summary>
          <p>Летом 2017 года была согласована передача «Ворот» из федеральной в областную собственность. Ключи вернулись организации фотохудожников в декабре, а вновь открыть двери для горожан удалось 10 февраля 2018 года.</p>
          <p>После оформления областной собственности и нового договора аренды «Ворота» продолжили выставочную и художественную деятельность и выросли в локальный культурный центр и центр арт-резиденций. В 2018 году здесь проходили сотни мероприятий, которые посетили тысячи людей.</p>
          <p>29 сентября 2025 года на общем собрании Союза фотохудожников была избрана новая команда управления: председатель правления Александр Матвеев, члены правления Геннадий Филиппович и Сергей Кондратенко. Началась новая веха в истории места.</p>
          <p>Продолжение следует…</p>
        </details>
        <h2 style="margin-top:32px">Фотографии из истории Ворот</h2>
        <div class="gal">${historyPhotos.map(x => `<figure><img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}"><figcaption>${esc(x[0])}</figcaption></figure>`).join("")}</div>
        <p style="margin-top:24px"><a class="link" href="https://vorotagallery.ru/about/history/" target="_blank" rel="noopener">Оригинал истории на официальном сайте ↗</a></p>
      </article>`;
  }
  // ============================================================
  // CONTACTS
  // ============================================================
  function contactsPage() {
    const coords = "54.7167%2C20.5178";
    const mapUrl = "https://yandex.ru/maps/?ll=20.5178%2C54.7167&z=16&text=" + encodeURIComponent("Калининград, улица Литовский Вал, 61");
    const mapImg = "https://static-maps.yandex.ru/1.x/?ll=20.5178%2C54.7167&z=16&size=900%2C420&l=map&pt=20.5178%2C54.7167%2Cpm2rdm";
    const routeUrl = "https://yandex.ru/maps/?rtext=~" + coords + "&rtt=auto";
    app.innerHTML = heading("Контакты", "Как нас найти и как с нами связаться.") + `
      <div class="page">
        <div class="info">
          <div class="r"><b>Адрес</b><span>Калининград, ул. Литовский вал, 61</span></div>
          <div class="r"><b>Время</b><span>Ежедневно 9:00–21:00</span></div>
          <div class="r"><b>Телефон</b><span><a class="link" href="tel:+79114992682">+7 (911) 499-26-82</a></span></div>
          <div class="r"><b>E-mail</b><span><a class="link" href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></span></div>
        </div>
        <a class="map-card" href="${mapUrl}" target="_blank" rel="noopener" aria-label="Открыть расположение Закхаймских ворот в Яндекс Картах">
          <img loading="lazy" src="${mapImg}" alt="Карта расположения Закхаймских ворот, Литовский вал, 61">
          <span>Открыть карту и построить маршрут ↗</span>
        </a>
        <div class="contacts-actions">
          <a class="btn" target="_blank" rel="noopener" href="${routeUrl}">Построить маршрут в Яндекс Картах</a>
          <a class="btn outline" target="_blank" rel="noopener" href="${mapUrl}">Открыть на карте</a>
        </div>
      </div>`;
  }

  // ============================================================
  // GALLERY
  // ============================================================
  const gallery = [
    ["Закхаймские ворота в Кёнигсберге", "https://vorotagallery.ru/wp-content/uploads/2018/11/sackheimer-tor.jpg"],
    ["Старый вид ворот и защитного вала", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_02_full.jpg"],
    ["Ворота в городской застройке", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_03_full.jpg"],
    ["Закхаймские ворота на старой фотографии", "https://vorotagallery.ru/wp-content/uploads/2018/11/73595900.jpg"],
    ["Ворота в начале XX века", "https://vorotagallery.ru/wp-content/uploads/2018/11/38186313_10214502655497805_2954433180293136384_n.jpg"],
    ["Ворота до восстановления", "https://vorotagallery.ru/wp-content/uploads/2019/01/imgp3079-679x1024.jpg"],
    ["Входная арка ворот", "https://vorotagallery.ru/wp-content/uploads/2019/01/18767564_1437098056333377_420694507694794013_n.jpg"],
    ["Интерьер арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/2013-04_fotomania-1.jpg"],
    ["Открытие арт-пространства", "https://vorotagallery.ru/wp-content/uploads/2019/01/10801771_1430865967135839_228022751824884476_n.jpg"],
    ["История Закхаймских ворот", "https://vorotagallery.ru/wp-content/uploads/2018/11/vorota_01_full.jpg"]
  ];

  function galleryPage() {
    app.innerHTML = heading("Галерея", "Арт-пространство «Ворота»")
      + `<div class="gal">${gallery.map(x => `
          <figure>
            <img loading="lazy" src="${esc(x[1])}" alt="${esc(x[0])}">
            <figcaption>${esc(x[0])}</figcaption>
          </figure>`).join("")}</div>`;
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
                  <td>${esc(lbl(EVENT_STATUS, x.status))}</td>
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
                value="${esc(dateInputValue(e.date_start))}">
              <input type="date" aria-label="Выбрать дату начала" data-date-picker="date_start">
            </div>
          </div>
          <div>
            <label>Дата окончания</label>
            <div class="date-entry">
              <input name="date_end" type="text" placeholder="дд.мм.гггг или дд.мм.гггг чч:мм"
                value="${esc(dateInputValue(e.date_end))}">
              <input type="date" aria-label="Выбрать дату окончания" data-date-picker="date_end">
            </div>
          </div>
          <div><label>Место</label><input name="venue" value="${esc(e.venue || "Арт-пространство «Ворота»")}"></div>
          <div><label>Адрес</label><input name="address" value="${esc(e.address || "Калининград, ул. Литовский вал, 61")}"></div>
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
          </details>` : ""}
        <div id="admin-form-error" class="note" aria-live="polite"></div>`;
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
                <td>${esc(lbl(ORDER_STATUS, o.status))}</td>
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
          + `<p class="note" style="margin-bottom:12px">${esc(o.buyer_name)} · ${esc(o.buyer_email)} · ${money(o.total_kopecks)} · ${esc(lbl(ORDER_STATUS, o.status))}</p>`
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
          <div id="admin-form-error" class="note" aria-live="polite"></div>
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
              <b>${esc(lbl(NOTIFY_CHANNEL, n.channel))}</b> → ${esc(n.recipient)} · ${esc(n.template)} · ${esc(lbl(NOTIFY_STATUS, n.status))} · ${esc(date(n.created_at))}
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
  function syncActiveNav() {
    const nav = $("nav.main");
    if (!nav) return;
    const here = location.hash || "#/";
    let seg0 = here.replace(/^#\/?/, "").split("?")[0].split("/")[0];
    try { seg0 = decodeURIComponent(seg0); } catch { /* keep raw */ }
    const aliases = {
      event: "afisha",
      order: "me",
      checkout: "me",
      password: "me",
      visit: "contacts",
      about: "history"
    };
    const target = aliases[seg0] || seg0;
    $$("a", nav).forEach((a) => {
      if (a.getAttribute("href") === "#" + (target ? "/" + target : "/")) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
    // Admin tabs highlight
    const adminNavEl = $(".admin-nav");
    if (adminNavEl) {
      const full = here.replace(/^#\/?/, "");
      $$("a", adminNavEl).forEach((a) => {
        const href = a.getAttribute("href") || "";
        const same = full === href.replace(/^#\/?/, "") ||
          (href === "#/admin" && (full === "" || full === "/" || full === "admin"));
        if (same) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    }
  }

  async function render() {
    stopPolling();
    cleanupQrUrls();

    const raw = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    const seg = path.split("/").filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const q = new URLSearchParams(query);

    const nav = $("nav.main");
    if (nav) nav.classList.remove("open");
    const burger = $("#burger");
    if (burger) burger.setAttribute("aria-expanded", "false");
    syncActiveNav();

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
    if (seg[0] === "history") return historyPage();
    if (seg[0] === "contacts") return contactsPage();

    const pages = {
      organizatoram: "Организаторам",
      offer: "Оферта и 152-ФЗ",
      faq: "Вопросы и ответы"
    };
    if (pages[seg[0]]) return cms(seg[0], pages[seg[0]]);

    return home();
  }

  // ============================================================
  // FORMS
  // ============================================================
  const HANDLED_FORMS = new Set([
    "order-form", "login-form", "register-form", "forgot-form",
    "reset-form", "profile-form", "checkin-form",
    "event-admin-form", "media-form", "ticket-type-form"
  ]);

  document.addEventListener("submit", async (ev) => {
    const f = ev.target;
    const formId = f.getAttribute("id");
    if (!formId || !HANDLED_FORMS.has(formId)) return;
    ev.preventDefault();
    if (f.dataset.submitting === "1") return;
    f.dataset.submitting = "1";

    const d = new FormData(f);
    const showError = (e) => {
      const target = $("#order-error") || $("#auth-error") || $("#profile-message")
        || $("#admin-form-error") || $("#checkin-result") || $("#reset-message");
      if (target) target.innerHTML = note(e.message, "error");
      else toast(e.message, "err");
    };

    try {
      if (formId === "order-form") {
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

      if (formId === "login-form" || formId === "register-form") {
        const isLogin = formId === "login-form";
        const body = isLogin
          ? { email: d.get("email"), password: d.get("password") }
          : { name: d.get("name"), email: d.get("email"), password: d.get("password") };
        const r = await api(isLogin ? "/auth/login" : "/auth/register", {
          method: "POST", body: JSON.stringify(body)
        });
        setTokens(r.access_token, r.refresh_token);
        toast("Вы вошли как " + (r.user?.name || r.user?.email || "пользователь"), "ok");
        const back = sessionStorage.getItem("vorota_post_login");
        sessionStorage.removeItem("vorota_post_login");
        location.hash = "#" + (back || "/afisha");
        return;
      }

      if (formId === "forgot-form") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email: d.get("email") }) });
        $("#auth-error").innerHTML = note("Если аккаунт существует, инструкция отправлена на e-mail.", "success");
        return;
      }

      if (formId === "reset-form") {
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ token: d.get("token"), new_password: d.get("new_password") })
        });
        $("#reset-message").innerHTML = note("Пароль обновлён. Теперь можно войти.", "success");
        return;
      }

      if (formId === "profile-form") {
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

      if (formId === "checkin-form") {
        const r = await api("/admin/check-in", { method: "POST", body: JSON.stringify({ code: d.get("code") }) });
        const labels = { ok: "Вход разрешён", already_used: "Билет уже использован", invalid: "Билет не найден", canceled: "Билет отменён" };
        const t = r.ticket;
        $("#checkin-result").innerHTML = note(labels[r.result] || r.result, r.result === "ok" ? "success" : "error")
          + (t ? `<p style="margin-top:10px"><b>${esc(t.holder_name)}</b> · ${esc(t.event?.title)} · ${esc(t.ticket_type?.name)} · ${esc(lbl(TICKET_STATUS, t.status))}${t.used_at ? " · " + esc(date(t.used_at)) : ""}</p>` : "");
        f.reset();
        return;
      }

      if (formId === "event-admin-form") {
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
          let iso;
          if (ru) {
            iso = `${ru[3]}-${ru[2]}-${ru[1]}T${(ru[4] || "12").padStart(2, "0")}:${(ru[5] || "00").padStart(2, "0")}:00+02:00`;
          } else {
            iso = v;
          }
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) throw new Error("Проверьте дату. Формат: 12.10.2006 или 12.10.2006 18:30.");
          return parsed.toISOString();
        };
        if (!coverUrl && !id) {
          coverUrl = "https://picsum.photos/seed/vorota-event/1200/800";
        }
        const slug = d.get("slug") || slugify(d.get("title")) || ("event-" + Date.now());
        const body = {
          title: d.get("title"),
          slug,
          subtitle: d.get("subtitle") || null,
          type: d.get("type"),
          description_html: d.get("description_html"),
          cover_url: coverUrl,
          date_start: toIso(d.get("date_start")),
          date_end: toIso(d.get("date_end")),
          venue: d.get("venue"),
          address: d.get("address") || "Калининград, ул. Литовский вал, 61",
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

      if (formId === "ticket-type-form") {
        const id = d.get("event_id");
        const body = {
          name: d.get("name"),
          price_kopecks: Number(d.get("price_kopecks") || 0),
          quantity_total: d.get("quantity_total") === "" ? null : Number(d.get("quantity_total")),
          per_order_limit: Number(d.get("per_order_limit") || 1)
        };
        await api("/admin/events/" + id + "/ticket-types", { method: "POST", body: JSON.stringify(body) });
        toast("Тип билета добавлен", "ok");
        location.hash = "#/admin/event/" + id;
        return;
      }

      if (formId === "media-form") {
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
      f.dataset.submitting = "0";
    }
  });

  // ============================================================
  // CLICKS
  // ============================================================
  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-auth-mode]") || ev.target;
    if (t.dataset?.authMode) { await authPage("", t.dataset.authMode); return; }

    if (t.id === "logout") { logout(); return; }
    if (t.id === "burger") {
      const nav = $("nav.main");
      const open = nav?.classList.toggle("open");
      t.setAttribute("aria-expanded", open ? "true" : "false");
      return;
    }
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
      if (el.dataset.qr) { await showQr(el.dataset.qr, el.dataset.qrToken || null); return; }
      if (el.dataset.cancel) {
        if (!confirm("Отменить заказ? Билеты будут аннулированы.")) return;
        const guest = JSON.parse(localStorage.getItem("vorota_guest_order") || "null");
        const token = el.dataset.cancelToken
          || (guest && String(guest.id) === String(el.dataset.cancel) ? guest.token : "");
        const suffix = token ? "?token=" + encodeURIComponent(token) : "";
        await api("/orders/" + el.dataset.cancel + "/cancel" + suffix, { method: "POST" });
        toast("Заказ отменён", "ok");
        render();
        return;
      }
      if (el.dataset.eventAction) {
        const id = el.dataset.id;
        const action = el.dataset.eventAction;
        const question = action === "delete"
          ? "Архивировать событие? Оно исчезнет из афиши."
          : action === "publish"
            ? "Опубликовать событие в афише?"
            : "Снять событие с публикации?";
        if (!confirm(question)) return;
        if (action === "publish") await api("/admin/events/" + id + "/publish", { method: "POST" });
        if (action === "unpublish") await api("/admin/events/" + id + "/unpublish", { method: "POST" });
        if (action === "delete") await api("/admin/events/" + id, { method: "DELETE" });
        toast("Изменения сохранены", "ok");
        location.hash = "#/admin/events";
        return;
      }
      if (el.dataset.ticketDelete) {
        if (!confirm("Удалить тип билета?")) return;
        await api("/admin/ticket-types/" + el.dataset.ticketDelete, { method: "DELETE" });
        toast("Тип билета удалён", "ok");
        render();
        return;
      }
      if (el.dataset.refund) {
        if (!confirm("Оформить возврат по заказу?")) return;
        await api("/admin/orders/" + el.dataset.refund + "/refund", { method: "POST" });
        toast("Возврат оформлен", "ok");
        render();
        return;
      }
      if (el.dataset.mediaDelete) {
        if (!confirm("Удалить файл из медиатеки?")) return;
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
    if (el.matches("[data-date-picker]") && el.value) {
      const wrap = el.closest(".date-entry");
      const target = wrap?.querySelector('input[type="text"]')
        || document.querySelector(`[name="${el.dataset.datePicker}"]`);
      if (target) {
        const [y, m, d] = el.value.split("-");
        const timeMatch = target.value.match(/(\d{2}):(\d{2})/);
        const time = timeMatch ? [timeMatch[1], timeMatch[2]] : ["12", "00"];
        target.value = `${d}.${m}.${y} ${time[0]}:${time[1]}`;
      }
    }
  });

  // Lightbox для галереи
  const lb = document.getElementById("lb");
  let lbReturnFocus = null;
  function closeLightbox() {
    if (!lb) return;
    lb.classList.remove("on");
    const back = lbReturnFocus;
    lbReturnFocus = null;
    if (back && typeof back.focus === "function") back.focus();
  }
  function openLightbox() {
    if (!lb) return;
    lbReturnFocus = document.activeElement;
    lb.classList.add("on");
    lb.focus();
  }
  if (lb) {
    lb.addEventListener("click", (e) => {
      if (e.target === lb || e.target.classList.contains("x")) closeLightbox();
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
        openLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.classList.contains("on")) return;
      if (e.key === "Escape") { closeLightbox(); return; }
      if (e.key === "Tab") {
        const focusable = $$('button, [href], input, [tabindex]:not([tabindex="-1"])', lb);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === lb)) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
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
