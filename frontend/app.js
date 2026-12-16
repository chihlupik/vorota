"use strict";
(() => {
  const API = (localStorage.getItem("vorota_api_url") || "http://94.232.42.161:8000/api/v1").replace(/\/$/, "");
  const app = document.querySelector("#app");
  const $ = (s) => document.querySelector(s);
  const state = { filters: { q: "", type: "", price: "", sort: "date_asc" } };
  const token = () => localStorage.getItem("access_token");
  const refreshToken = () => localStorage.getItem("refresh_token");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = n => n == null ? "Цена уточняется" : n === 0 ? "Бесплатно" : new Intl.NumberFormat("ru-RU", {style:"currency",currency:"RUB"}).format(n / 100);
  const date = v => v ? new Intl.DateTimeFormat("ru-RU", {dateStyle:"long",timeStyle:"short",timeZone:"Europe/Kaliningrad"}).format(new Date(v)) : "Дата уточняется";
  const image = v => !v ? "" : /^https?:\/\//i.test(v) ? v : API.replace(/\/api\/v1$/, "") + v;
  const types = {exhibition:"Выставка",lecture:"Лекция",masterclass:"Мастер-класс",concert:"Концерт",theatre:"Спектакль",tour:"Экскурсия",other:"Другое"};
  const note = (s, kind="") => '<div class="notice '+kind+'">'+esc(s)+'</div>';
  const heading = (s, sub="") => '<div class="sec"><div><div class="kick">Арт-пространство «Ворота»</div><h2>'+esc(s)+'</h2>'+(sub?'<p>'+esc(sub)+'</p>':"")+'</div></div>';
  async function api(path, options={}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type","application/json");
    if (token()) headers.set("Authorization","Bearer "+token());
    let response = await fetch(API+path,{...options,headers});
    if (response.status===401 && !path.startsWith("/auth/") && refreshToken()) {
      const r = await fetch(API+"/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refresh_token:refreshToken()})});
      if (r.ok) {
        const pair=await r.json(); localStorage.setItem("access_token",pair.access_token); localStorage.setItem("refresh_token",pair.refresh_token);
        headers.set("Authorization","Bearer "+pair.access_token); response=await fetch(API+path,{...options,headers});
      } else logout(false);
    }
    if (!response.ok) { let data={}; try{data=await response.json()}catch{}; throw new Error(data?.error?.message || data?.detail || "Ошибка API: "+response.status); }
    if (response.status===204) return null;
    return (response.headers.get("content-type")||"").includes("json") ? response.json() : response;
  }
  function logout(redirect=true) { localStorage.removeItem("access_token");localStorage.removeItem("refresh_token");if(redirect)location.hash="#/me"; }
  function card(e) {
    return '<article class="card"><a class="ph" href="#/event/'+encodeURIComponent(e.slug)+'">'+(e.cover_url?'<img loading="lazy" src="'+esc(image(e.cover_url))+'" alt="'+esc(e.title)+'">':'<div style="aspect-ratio:16/10;background:#f4f4f2"></div>')+'<span class="tag">'+esc(types[e.type]||"Событие")+'</span></a><div class="body"><div class="kick">'+esc(date(e.date_start))+'</div><h3><a href="#/event/'+encodeURIComponent(e.slug)+'">'+esc(e.title)+'</a></h3><div class="date">'+esc(e.venue||"Арт-пространство «Ворота»")+'</div><div class="row"><span class="price">'+money(e.min_price_kopecks)+'</span><a class="link" href="#/event/'+encodeURIComponent(e.slug)+'">Подробнее →</a></div></div></article>';
  }
  async function getEvents() {
    const params=new URLSearchParams({page:"1",page_size:"60",sort:state.filters.sort});
    Object.entries(state.filters).forEach(([k,v])=>{if(v)params.set(k,v)});
    const data=await api("/events?"+params);return data.items||data;
  }
  function hero() {
    return '<section class="hero"><div class="in"><div class="kick">Калининград · с 2013 года</div><h1>Место, где <span>искусство</span> встречается с городом</h1><p>Арт-пространство в исторических Закхаймских воротах. Выставки, лекции, музыка и новые впечатления.</p><div class="cta"><a class="btn" href="#/afisha">Смотреть афишу</a><a class="btn woutline" href="#/visit">Как нас найти</a></div></div></section><div class="marquee"><div class="track">ИСКУССТВО <b>✳</b> ГОРОД <b>✳</b> ВСТРЕЧИ <b>✳</b> ВЫСТАВКИ <b>✳</b></div></div>';
  }
  async function home() {
    try {const events=await getEvents();app.innerHTML=hero()+heading("Ближайшие события","Выставки, лекции, мастер-классы и встречи.")+(events.length?'<div class="grid">'+events.slice(0,6).map(card).join("")+'</div>':'<div class="empty">Скоро здесь появятся события.</div>')+'<div class="actions"><a class="btn" href="#/afisha">Вся афиша</a><a class="btn outline" href="#/about">О пространстве</a></div>';}
    catch(e){app.innerHTML=hero()+heading("Афиша")+note("Не удалось подключиться к backend: "+e.message,"error");}
  }
  function debounce(fn,ms){let timer;return (...args)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...args),ms)};}
  async function afisha() {
    app.innerHTML=heading("Афиша","Выберите событие и оформите билет онлайн.")+'<div class="tabs"><button class="on" data-type="">Все</button>'+Object.entries(types).map(([k,v])=>'<button data-type="'+k+'">'+v+'</button>').join("")+'</div><div class="inline-form"><input id="q" class="search" placeholder="Поиск по названию"><select id="price" class="search"><option value="">Любая цена</option><option value="free">Бесплатно</option><option value="paid">Платные</option></select><select id="sort" class="search"><option value="date_asc">Сначала ближайшие</option><option value="date_desc">Сначала поздние</option><option value="price_asc">По цене</option></select></div><div id="event-list" class="grid" style="margin-top:24px">Загрузка…</div>';
    const load=async()=>{const el=$("#event-list");el.textContent="Загрузка…";try{const events=await getEvents();el.innerHTML=events.length?events.map(card).join(""):'<div class="empty">Событий не найдено.</div>';}catch(e){el.innerHTML=note(e.message,"error");}};
    $("#q").oninput=debounce(async e=>{state.filters.q=e.target.value;await load();},300);
    $("#price").onchange=async e=>{state.filters.price=e.target.value;await load();};
    $("#sort").onchange=async e=>{state.filters.sort=e.target.value;await load();};
    document.querySelectorAll("[data-type]").forEach(b=>b.onclick=async()=>{state.filters.type=b.dataset.type;document.querySelectorAll("[data-type]").forEach(x=>x.classList.toggle("on",x===b));await load();});
    await load();
  }
  function orderForm(event) {
    const typesAvailable=(event.ticket_types||[]).filter(t=>t.sales_active!==false);
    if(!typesAvailable.length)return note("Для этого события сейчас нет доступных билетов.");
    return '<h2>Билеты и регистрация</h2><form id="order-form" class="stack"><input type="hidden" name="event_id" value="'+event.id+'">'+typesAvailable.map(t=>'<div class="tt"><div><b>'+esc(t.name)+'</b><div class="m">'+money(t.price_kopecks)+' · осталось '+(t.quantity_left??"∞")+'</div></div><input style="width:100px" type="number" min="0" max="'+Math.min(t.per_order_limit||10,t.quantity_left??99)+'" value="0" name="ticket_'+t.id+'" data-ticket="'+t.id+'"></div>').join("")+'<div><label>Имя</label><input name="name" required></div><div><label>E-mail</label><input name="email" type="email" required></div><div><label>Телефон</label><input name="phone" type="tel"></div><label class="check"><input type="checkbox" name="consent" required>Согласен(на) на обработку персональных данных.</label><button class="btn">Оформить заказ</button><div id="order-error" class="note"></div></form>';
  }
  async function eventPage(slug) {
    try {const e=await api("/events/"+encodeURIComponent(slug));app.innerHTML='<div class="crumb"><a href="#/">Главная</a> / <a href="#/afisha">Афиша</a></div><div class="split"><div>'+(e.cover_url?'<img class="event-cover" src="'+esc(image(e.cover_url))+'" alt="'+esc(e.title)+'">':'')+'</div><div class="page"><div class="kick">'+esc(types[e.type]||"Событие")+'</div><h1>'+esc(e.title)+'</h1><p>'+esc(e.subtitle||"")+'</p><div class="info"><div class="r"><b>Дата</b><span>'+esc(date(e.date_start))+'</span></div><div class="r"><b>Место</b><span>'+esc(e.venue||"Ворота")+'</span></div><div class="r"><b>Адрес</b><span>'+esc(e.address||"Калининград, Литовский вал, 61")+'</span></div><div class="r"><b>Возраст</b><span>'+esc(e.age_limit||"—")+'</span></div></div><div class="desc">'+(e.description_html||"")+'</div>'+orderForm(e)+'</div></div>';}
    catch(e){app.innerHTML=heading("Событие не найдено")+note(e.message,"error");}
  }
  function ticketCard(t){return '<div class="ticket-card"><div class="kick">Электронный билет</div><h3>'+esc(t.event?.title||"Ворота")+'</h3><p>'+esc(t.holder_name||"")+' · '+esc(t.ticket_type?.name||"")+'</p><p>'+esc(date(t.event?.date_start))+'</p><p>Код: <b>'+esc(t.code)+'</b></p><span class="status">'+esc(t.status)+'</span></div>';}
  async function authPage(message="") {
    app.innerHTML=heading("Вход и регистрация")+'<div class="split"><form id="login-form" class="stack"><h3>Вход</h3><label>E-mail<input name="email" type="email" required></label><label>Пароль<input name="password" type="password" required></label><button class="btn">Войти</button></form><form id="register-form" class="stack"><h3>Создать аккаунт</h3><label>Имя<input name="name" required></label><label>E-mail<input name="email" type="email" required></label><label>Пароль (от 8 символов)<input name="password" type="password" minlength="8" required></label><button class="btn outline">Регистрация</button></form></div><div id="auth-error" class="note">'+esc(message)+'</div>';
  }
  async function mePage() {
    if(!token()){await authPage();return;}
    try {const user=await api("/me");const [ordersData,ticketsData]=await Promise.all([api("/me/orders?page=1&page_size=30"),api("/me/tickets?scope=upcoming")]);const orders=ordersData.items||ordersData,tickets=ticketsData.items||ticketsData;
      app.innerHTML=heading("Личный кабинет","Здравствуйте, "+(user.name||user.email))+'<button class="btn outline" id="logout">Выйти</button><div class="split" style="margin-top:24px"><form id="profile-form" class="stack"><h3>Профиль</h3><label>Имя<input name="name" value="'+esc(user.name)+'" required></label><label>Телефон<input name="phone" value="'+esc(user.phone||"")+'"></label><label class="check"><input type="checkbox" name="notify_email" '+(user.notify_email?"checked":"")+'>Уведомления по e-mail</label><label class="check"><input type="checkbox" name="notify_telegram" '+(user.notify_telegram?"checked":"")+'>Уведомления Telegram</label><button class="btn">Сохранить</button></form><div><h3>Мои билеты</h3>'+(tickets.length?tickets.map(ticketCard).join(""):"<p>Предстоящих билетов пока нет.</p>")+'</div></div><h2>Заказы</h2><table><thead><tr><th>Номер</th><th>Дата</th><th>Сумма</th><th>Статус</th></tr></thead><tbody>'+orders.map(o=>'<tr><td>'+esc(o.number||o.id)+'</td><td>'+esc(date(o.created_at))+'</td><td>'+money(o.total_kopecks)+'</td><td>'+esc(o.status)+'</td></tr>').join("")+'</tbody></table>';
    } catch(e){logout(false);await authPage(e.message);}
  }
  async function publicTicket(code){try{const t=await api("/public/tickets/"+encodeURIComponent(code));app.innerHTML=heading("Электронный билет")+ticketCard(t);}catch(e){app.innerHTML=heading("Билет не найден")+note(e.message,"error");}}
  async function adminPage(tab="overview") {
    let user;try{user=await api("/me");}catch{app.innerHTML=heading("Администрирование")+note("Войдите в аккаунт.")+'<a class="btn" href="#/me">Войти</a>';return;}
    if(user.role!=="admin"){app.innerHTML=heading("Доступ запрещён")+note("Требуется роль администратора.","error");return;}
    const nav='<div class="admin-nav"><a href="#/admin">Обзор</a><a href="#/admin/checkin">Проверка билетов</a><a href="#/admin/events">События</a><a href="#/admin/orders">Заказы</a><a href="#/admin/pages">CMS</a></div>';
    if(tab==="checkin"){app.innerHTML=heading("Проверка билетов")+nav+'<form id="checkin-form" class="stack"><label>Код билета</label><input name="code" required autofocus><button class="btn">Проверить билет</button></form><div id="checkin-result"></div>';return;}
    if(["events","orders","pages"].includes(tab)){const path=tab==="events"?"/admin/events?page=1&page_size=100":tab==="orders"?"/admin/orders?page=1&page_size=100":"/admin/pages";try{const d=await api(path),items=d.items||d;app.innerHTML=heading(tab==="events"?"События":tab==="orders"?"Заказы":"CMS — страницы")+nav+'<table><thead><tr><th>Название</th><th>Статус</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+esc(x.title||x.number||x.slug||x.id)+'</td><td>'+esc(x.status||"—")+'</td></tr>').join("")+'</tbody></table>';}catch(e){app.innerHTML=heading("Админ-панель")+nav+note(e.message,"error");}return;}
    try{const a=await api("/admin/analytics/overview");app.innerHTML=heading("Панель администратора","Показатели за последние 30 дней")+nav+'<div class="kpi"><div class="c"><b>'+money(a.revenue_kopecks)+'</b><span>Выручка</span></div><div class="c"><b>'+a.orders_paid+'</b><span>Оплачено заказов</span></div><div class="c"><b>'+a.tickets_sold+'</b><span>Продано билетов</span></div><div class="c"><b>'+a.registrations+'</b><span>Регистрации</span></div><div class="c"><b>'+a.checkins+'</b><span>Проходы</span></div><div class="c"><b>'+Math.round((a.conversion||0)*100)+'%</b><span>Конверсия</span></div></div><h2>Популярные события</h2><table><thead><tr><th>Событие</th><th>Билеты</th><th>Выручка</th></tr></thead><tbody>'+(a.top_events||[]).map(x=>'<tr><td>'+esc(x.title)+'</td><td>'+x.tickets+'</td><td>'+money(x.revenue_kopecks)+'</td></tr>').join("")+'</tbody></table>';}
    catch(e){app.innerHTML=heading("Админ-панель")+nav+note(e.message,"error");}
  }
  async function cms(slug,title){try{const p=await api("/pages/"+slug);app.innerHTML=heading(p.title||title)+'<article class="page">'+(p.content_html||"")+'</article>';}catch(e){app.innerHTML=heading(title)+note(e.message);}}
  async function render(){
    const route=decodeURIComponent(location.hash.replace(/^#\/?/,"")).split("/");
    $("#nav")?.classList.remove("open");
    if(!route[0])return home();
    if(route[0]==="afisha")return afisha();
    if(route[0]==="event"&&route[1])return eventPage(route[1]);
    if(route[0]==="me")return mePage();
    if(route[0]==="t"&&route[1])return publicTicket(route[1]);
    if(route[0]==="admin")return adminPage(route[1]||"overview");
    const pages={about:"О пространстве",organizatoram:"Организаторам",contacts:"Контакты",offer:"Оферта и 152-ФЗ",faq:"Вопросы и ответы"};
    if(pages[route[0]])return cms(route[0],pages[route[0]]);
    if(route[0]==="visit"||route[0]==="gallery"){app.innerHTML=heading(route[0]==="visit"?"Посещение":"Галерея")+'<div class="page"><p>Калининград, ул. Литовский вал, 61. Ежедневно 9:00–21:00.</p></div>';return;}
    return home();
  }
  document.addEventListener("submit",async e=>{
    const form=e.target;if(!form.id)return;e.preventDefault();
    try{
      if(form.id==="order-form"){
        const d=new FormData(form),items=[...form.querySelectorAll("[data-ticket]")].map(x=>({ticket_type_id:Number(x.dataset.ticket),quantity:Number(x.value)})).filter(x=>x.quantity>0);
        if(!items.length)throw Error("Выберите хотя бы один билет.");
        const order=await api("/orders",{method:"POST",body:JSON.stringify({event_id:Number(d.get("event_id")),items,buyer:{name:d.get("name"),email:d.get("email"),phone:d.get("phone")||null},consent:d.get("consent")==="on"})});
        if(order.guest_token)localStorage.setItem("vorota_guest_order",JSON.stringify({id:order.id,token:order.guest_token}));
        if(order.confirmation_url){location.href=order.confirmation_url;return;}
        app.innerHTML=heading("Заказ оформлен")+note("Заказ "+(order.number||order.id)+" успешно оформлен.","success")+(order.tickets||[]).map(ticketCard).join("");return;
      }
      if(form.id==="login-form"||form.id==="register-form"){
        const d=new FormData(form),isLogin=form.id==="login-form",body=isLogin?{email:d.get("email"),password:d.get("password")}:{name:d.get("name"),email:d.get("email"),password:d.get("password")};
        const result=await api(isLogin?"/auth/login":"/auth/register",{method:"POST",body:JSON.stringify(body)});
        localStorage.setItem("access_token",result.access_token);localStorage.setItem("refresh_token",result.refresh_token);location.hash="#/me";return;
      }
      if(form.id==="profile-form"){
        const d=new FormData(form);await api("/me",{method:"PATCH",body:JSON.stringify({name:d.get("name"),phone:d.get("phone")||null,notify_email:d.get("notify_email")==="on",notify_telegram:d.get("notify_telegram")==="on"})});alert("Профиль сохранён");return;
      }
      if(form.id==="checkin-form"){
        const d=new FormData(form),r=await api("/admin/check-in",{method:"POST",body:JSON.stringify({code:d.get("code")})}),t=r.ticket;
        const labels={ok:"Вход разрешён",already_used:"Билет уже использован",invalid:"Билет не найден",canceled:"Билет отменён"};
        $("#checkin-result").innerHTML=note(labels[r.result]||r.result,r.result==="ok"?"success":"error")+(t?'<p>'+esc(t.holder_name)+' · '+esc(t.event?.title)+' · '+esc(t.status)+'</p>':"");return;
      }
    }catch(error){const el=$("#order-error")||$("#auth-error");if(el)el.textContent=error.message;else alert(error.message);}
  });
  document.addEventListener("click",e=>{if(e.target.id==="logout")logout();if(e.target.id==="burger")$("#nav").classList.toggle("open");});
  window.addEventListener("hashchange",render);
  render();
})();