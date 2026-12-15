"""Idempotent demo data for the «Ворота» backend.

Run from the ``backend`` directory::

    python -m app.seed

The script is safe to run repeatedly: users are matched by email, events and
pages by slug, ticket types by ``(event_id, name)`` and demo orders by number.
It creates the two specification accounts, eight upcoming events, two past
events, about forty demo orders with tickets and the five static pages.
"""

from __future__ import annotations

import random
import secrets
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal, engine
from app.models import Base, Event, Media, Order, Page, Ticket, TicketType, User
from app.models.enums import (
    EventStatus,
    EventType,
    OrderStatus,
    PageStatus,
    PaymentProvider,
    TicketStatus,
    UserRole,
)
from app.services.security import hash_password
from app.services.time import utcnow

TZ = ZoneInfo("Europe/Kaliningrad")

ADMIN_EMAIL = "admin@vorota.local"
ADMIN_PASSWORD = "VorotaAdmin123!"
DEMO_EMAIL = "demo@vorota.local"
DEMO_PASSWORD = "Demo1234!"

ADDRESS = "Калининград, ул. Литовский вал, 61"
VENUE = "Арт-пространство «Ворота» (Закхаймские ворота)"
COVER_BASE = "https://picsum.photos/seed"

PAGES: dict[str, dict[str, str]] = {
    "about": {
        "title": "О пространстве",
        "seo_title": "Арт-пространство «Ворота» — история Закхаймских ворот",
        "seo_description": (
            "Арт-пространство «Ворота» в Закхаймских воротах Калининграда: "
            "выставки, лекции и концерты с 2013 года."
        ),
        "content_html": """
<article>
  <h1>Арт-пространство «Ворота»</h1>
  <p>«Ворота» — это арт-пространство в историческом здании Закхаймских ворот
  в Калининграде. Мы открылись в 2013 году и с тех пор стали одной из главных
  площадок, где встречаются фотография, живопись, музыка, театр и разговор
  о городе.</p>

  <h2>Закхаймские ворота</h2>
  <p>Закхаймские ворота построены в середине XIX века и были частью городских
  укреплений Кёнигсберга. Сегодня это памятник архитектуры и живой культурный
  организм: под кирпичными сводами проходят выставки, лекции, мастер-классы,
  концерты и спектакли. Мы бережно относимся к зданию и стараемся, чтобы
  современное искусство не спорило с историей, а продолжало её.</p>

  <h2>Что у нас происходит</h2>
  <ul>
    <li>фотовыставки и выставки живописи калининградских и российских авторов;</li>
    <li>лекции об искусстве, фотографии, архитектуре и городской среде;</li>
    <li>мастер-классы для взрослых и детей;</li>
    <li>концерты, театральные вечера и творческие встречи;</li>
    <li>фотосеминары и прогулки по Балтийскому побережью.</li>
  </ul>

  <p>Вход в само пространство свободный. На часть событий нужна регистрация
  или билет, на часть — нет: мы всегда пишем об этом в афише. Мы работаем
  ежедневно с 09:00 до 21:00, вход со стороны Литовского вала.</p>

  <p>Оператор пространства — Калининградское отделение Союза фотохудожников
  России. Мы рады гостям, художникам, организаторам и всем, кто хочет
  сделать город интереснее.</p>
</article>
""".strip(),
    },
    "organizatoram": {
        "title": "Организаторам",
        "seo_title": "Аренда зала в «Воротах» — площадка для событий в Калининграде",
        "seo_description": (
            "Аренда зала в арт-пространстве «Ворота»: выставки, лекции, "
            "концерты, съёмки и презентации в центре Калининграда."
        ),
        "content_html": """
<article>
  <h1>Организаторам</h1>
  <p>Мы открыты к сотрудничеству с художниками, лекторами, музыкантами,
  театрами, образовательными проектами и компаниями, которым нужна
  атмосферная площадка в Калининграде.</p>

  <h2>Что можно провести в «Воротах»</h2>
  <ul>
    <li>выставку фотографии, живописи или графики;</li>
    <li>лекцию, семинар, презентацию или образовательный курс;</li>
    <li>концерт, поэтический вечер или театральный показ;</li>
    <li>мастер-класс, фотосессию или съёмку;</li>
    <li>корпоративное мероприятие и закрытый показ.</li>
  </ul>

  <h2>Залы и оснащение</h2>
  <p>В нашем распоряжении выставочный зал с кирпичными сводами, лекторий
  и сцена. Есть проектор, экран, звук, базовый свет и Wi-Fi. Вместимость
  зависит от формата: от камерных встреч на 20 человек до событий на 80–100
  гостей. Мы поможем с расстановкой, техническим райдером и логистикой.</p>

  <h2>Условия аренды</h2>
  <p>Стоимость аренды рассчитывается индивидуально и зависит от даты,
  длительности, формата и необходимого оборудования. Для некоммерческих
  культурных проектов действуют специальные условия. Мы всегда обсуждаем
  возможность партнёрства и совместных программ.</p>

  <h2>Как подать заявку</h2>
  <p>Напишите нам на <a href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a>
  или позвоните по телефону <a href="tel:+74012500000">+7 (4012) 50-00-00</a>.
  В письме расскажите о проекте, желаемых датах, количестве гостей и
  технических потребностях. Мы ответим в течение двух рабочих дней и
  предложим свободные слоты.</p>

  <p>Приходите знакомиться: мы с радостью покажем пространство и обсудим,
  как воплотить вашу идею.</p>
</article>
""".strip(),
    },
    "faq": {
        "title": "Частые вопросы",
        "seo_title": "FAQ — арт-пространство «Ворота»",
        "seo_description": (
            "Ответы на частые вопросы о посещении «Ворот»: вход, билеты, "
            "часы работы, экскурсии и возврат."
        ),
        "content_html": """
<article>
  <h1>Частые вопросы</h1>

  <h2>Нужен ли билет, чтобы зайти в «Ворота»?</h2>
  <p>Вход в само пространство свободный. У части событий есть билеты или
  бесплатная регистрация, у части — нет. Если на событии указано «свободный
  вход», приходите без регистрации, но учитывайте, что количество мест в зале
  может быть ограничено.</p>

  <h2>Как купить билет?</h2>
  <p>Билеты продаются на этом сайте в разделе «Афиша». Выберите событие,
  нажмите «Купить билет», оплатите заказ — и получите письмо с билетом и
  QR-кодом. Билет также доступен в личном кабинете.</p>

  <h2>Можно ли прийти без распечатки билета?</h2>
  <p>Да. Покажите QR-код с экрана телефона на входе. Администратор считает
  код и подтвердит вход. Пожалуйста, не передавайте один QR-код нескольким
  людям: он действует только один раз.</p>

  <h2>Что делать, если не пришло письмо с билетом?</h2>
  <p>Проверьте папку «Спам» и правильность адреса электронной почты. Если
  письма всё равно нет, откройте личный кабинет — билеты сохраняются там.
  Также можно написать нам на info@vorotagallery.ru, и мы поможем.</p>

  <h2>Можно ли вернуть билет?</h2>
  <p>Условия возврата указаны в оферте. Если событие отменено или перенесено,
  мы свяжемся с вами и вернём стоимость билета. По вопросам возврата
  напишите на info@vorotagallery.ru.</p>

  <h2>Во сколько вы работаете?</h2>
  <p>Пространство открыто ежедневно с 09:00 до 21:00. Время конкретных
  событий смотрите в афише: вечерние программы могут начинаться позже.</p>

  <h2>Как добраться?</h2>
  <p>Мы находимся по адресу: Калининград, ул. Литовский вал, 61
  (Закхаймские ворота). Удобно добираться на общественном транспорте до
  остановки «Литовский вал» или пешком от центра города. Рядом есть
  парковка.</p>

  <h2>Есть ли экскурсии?</h2>
  <p>Да, мы проводим экскурсии по выставкам и по истории Закхаймских ворот.
  Групповые экскурсии — по предварительной записи. Напишите нам, и мы
  подберём формат.</p>

  <h2>Можно ли прийти с детьми?</h2>
  <p>Конечно. Обратите внимание на возрастное ограничение в карточке
  события. На семейные мастер-классы и выставки дети часто проходят
  бесплатно или по льготному билету — уточняйте в описании события.</p>
</article>
""".strip(),
    },
    "contacts": {
        "title": "Контакты",
        "seo_title": "Контакты арт-пространства «Ворота» в Калининграде",
        "seo_description": (
            "Как нас найти: Калининград, ул. Литовский вал, 61. "
            "Ежедневно 09:00–21:00. Телефон и email для связи."
        ),
        "content_html": """
<article>
  <h1>Контакты</h1>

  <h2>Адрес</h2>
  <p>Калининград, ул. Литовский вал, 61<br />
  Закхаймские ворота, арт-пространство «Ворота»</p>

  <h2>Часы работы</h2>
  <p>Ежедневно с 09:00 до 21:00. Время событий уточняйте в афише.</p>

  <h2>Связаться с нами</h2>
  <ul>
    <li>Телефон: <a href="tel:+74012500000">+7 (4012) 50-00-00</a></li>
    <li>Email: <a href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></li>
    <li>Для организаторов: <a href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a></li>
    <li>Социальные сети: мы публикуем анонсы и фотографии в группе «Ворота» во ВКонтакте.</li>
  </ul>

  <h2>Как добраться</h2>
  <p>Общественным транспортом — до остановки «Литовский вал», далее пешком
  около трёх минут. От площади Победы — примерно 15 минут пешком. Рядом
  находится парковка. Вход в пространство — со стороны Литовского вала,
  ориентируйтесь на кирпичную арку Закхаймских ворот.</p>

  <h2>Для прессы и партнёров</h2>
  <p>По вопросам интервью, съёмок и партнёрских проектов пишите на
  <a href="mailto:info@vorotagallery.ru">info@vorotagallery.ru</a>
  с пометкой «Пресса» или «Партнёрство».</p>
</article>
""".strip(),
    },
    "offer": {
        "title": "Публичная оферта",
        "seo_title": "Публичная оферта — арт-пространство «Ворота»",
        "seo_description": (
            "Публичная оферта на приобретение билетов и согласие на обработку "
            "персональных данных (152-ФЗ)."
        ),
        "content_html": """
<article>
  <h1>Публичная оферта</h1>
  <p>Настоящий документ является публичной офертой арт-пространства «Ворота»
  (далее — Организатор) и определяет условия приобретения билетов и
  посещения мероприятий. Оплата билета означает полное согласие с офертой.</p>

  <h2>1. Предмет оферты</h2>
  <p>Организатор предоставляет посетителю право посещения выбранного
  мероприятия на условиях, указанных в карточке события и настоящей оферте.
  Билет действителен на одно лицо и на одно мероприятие, если иное прямо не
  указано в описании.</p>

  <h2>2. Порядок покупки</h2>
  <p>Посетитель выбирает событие и тип билета, заполняет данные покупателя и
  оплачивает заказ. После успешной оплаты на указанный email направляется
  билет с уникальным QR-кодом. Билет является документом на вход и не подлежит
  передаче третьим лицам без согласия Организатора.</p>

  <h2>3. Возврат и перенос</h2>
  <p>Возврат билета возможен в соответствии с законодательством Российской
  Федерации и условиями конкретного мероприятия. Если мероприятие отменено
  или перенесено по инициативе Организатора, посетителю возвращается полная
  стоимость билета либо предлагается замена на другую дату. Для оформления
  возврата обратитесь на info@vorotagallery.ru.</p>

  <h2>4. Правила посещения</h2>
  <p>Посетитель обязуется соблюдать общественный порядок, бережно относиться
  к имуществу и экспонатам, выполнять требования администраторов. Организатор
  вправе отказать во входе при нарушении правил. Фото- и видеосъёмка на
  мероприятиях допускается только с разрешения Организатора.</p>

  <h2>5. Согласие на обработку персональных данных</h2>
  <p>Оформляя заказ, посетитель даёт согласие на обработку персональных
  данных (имя, email, телефон) в соответствии с Федеральным законом
  № 152-ФЗ «О персональных данных». Данные используются для оформления
  билетов, направления уведомлений о заказе и мероприятии, а также для
  аналитики посещаемости в обезличенном виде. Согласие действует до его
  отзыва; отозвать согласие можно письмом на info@vorotagallery.ru.</p>

  <h2>6. Реквизиты и контакты</h2>
  <p>Арт-пространство «Ворота»<br />
  Адрес: Калининград, ул. Литовский вал, 61<br />
  Email: info@vorotagallery.ru<br />
  Телефон: +7 (4012) 50-00-00</p>

  <p>Организатор оставляет за собой право вносить изменения в настоящую
  оферту. Актуальная версия всегда опубликована на этой странице.</p>
</article>
""".strip(),
    },
}


def dt(year: int, month: int, day: int, hour: int = 12, minute: int = 0) -> datetime:
    return datetime(year, month, day, hour, minute, tzinfo=TZ)


def cover_url(slug: str) -> str:
    return f"{COVER_BASE}/{slug}/1200/800"


def gallery(slug: str) -> list[str]:
    return [f"{COVER_BASE}/{slug}-{index}/1200/800" for index in range(1, 4)]


def external_links(*links: tuple[str, str]) -> list[dict[str, str]]:
    return [{"platform": platform, "url": url} for platform, url in links]


EVENTS: list[dict] = [
    {
        "slug": "tam-za-tumanami",
        "title": "Фотовыставка «Там, за туманами…»",
        "subtitle": "Балтийский берег в объективе калининградских фотографов",
        "type": EventType.exhibition,
        "date_start": dt(2026, 12, 10, 12),
        "date_end": dt(2027, 1, 15, 21),
        "age_limit": "6+",
        "cover_alt": (
            "Туман над Балтийским морем и силуэт рыбацкой лодки на рассвете"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-tam-za-tumanami"),
            ("vk", "https://vk.com/vorota_gallery"),
        ),
        "ticket_types": [],
        "description_html": """
<p>Выставка «Там, за туманами…» — это медленное путешествие вдоль балтийского
берега. Фотографы из Калининграда, Светлогорска и Зеленоградска показывают
море, которое мы привыкли видеть каждый день, но редко замечаем: утреннюю
дымку над дюнами, мокрый песок после шторма, свет, который появляется на
несколько минут и исчезает.</p>
<p>В экспозиции — более сорока крупноформатных отпечатков и небольшой
архив плёночных негативов. Выставка проходит в выставочном зале под
кирпичными сводами Закхаймских ворот. Вход свободный: приходите в часы
работы пространства, рассматривайте, останавливайтесь, возвращайтесь.</p>
<p>Куратор — Марина Волкова. В рамках выставки пройдут встречи с авторами
и экскурсии по предварительной записи.</p>
""".strip(),
    },
    {
        "slug": "svet-i-cvet",
        "title": "Выставка живописи «Свет и цвет»",
        "subtitle": "Живопись и графика художников Северо-Запада",
        "type": EventType.exhibition,
        "date_start": dt(2026, 12, 20, 12),
        "date_end": dt(2027, 1, 25, 21),
        "age_limit": "6+",
        "cover_alt": (
            "Яркие абстрактные полотна на кирпичной стене выставочного зала"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-svet-i-cvet"),
            ("kassir", "https://example.com/kassir-svet-i-cvet"),
        ),
        "ticket_types": [
            {"name": "Входной", "price_kopecks": 30000, "quantity_total": 200},
            {"name": "Льготный", "price_kopecks": 15000, "quantity_total": 200},
        ],
        "description_html": """
<p>«Свет и цвет» — выставка о том, как меняется пространство в зависимости
от времени дня и от того, как на него смотреть. В экспозиции — живопись,
графика и несколько объектов художников из Калининграда, Санкт-Петербурга
и Мурманска.</p>
<p>Здесь нет единого сюжета: есть цвет, который спорит со светом, и свет,
который меняет цвет. Кураторы собрали работы, в которых важнее не
изображение, а состояние — тёплое, тревожное, тихое или почти праздничное.</p>
<p>Выставка открыта ежедневно с 12:00 до 21:00. Билеты можно купить на сайте
или на входе. Для школьников, студентов и пенсионеров действует льготный
тариф. По выходным проходят экскурсии с куратором.</p>
""".strip(),
    },
    {
        "slug": "kak-chitat-fotografiyu",
        "title": "Лекция «Как читать фотографию»",
        "subtitle": "Разговор о кадре, смысле и визуальных кодах",
        "type": EventType.lecture,
        "date_start": dt(2026, 12, 22, 19),
        "date_end": dt(2026, 12, 22, 21),
        "age_limit": "12+",
        "cover_alt": (
            "Зрители в лекционном зале рассматривают фотографии на большом экране"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-kak-chitat-fotografiyu"),
        ),
        "ticket_types": [
            {"name": "Регистрация", "price_kopecks": 0, "quantity_total": 40},
        ],
        "description_html": """
<p>Почему одни фотографии запоминаются, а другие — нет? Что делает кадр
осмысленным: композиция, свет, момент или наша готовность смотреть? На
лекции разберём, как устроен фотографический образ и как научиться
замечать в снимке больше, чем сюжет.</p>
<p>Вместе с искусствоведом Анной Крыловой мы посмотрим на работы классиков
и современных авторов, поговорим о визуальных кодах, контексте и о том,
почему фотография — это всегда разговор между автором и зрителем.</p>
<p>Лекция рассчитана на широкую аудиторию: специальные знания не нужны.
Регистрация бесплатная, количество мест ограничено — пожалуйста, записывайтесь
заранее. Вход в пространство свободный.</p>
""".strip(),
    },
    {
        "slug": "cianotipiya-solnechnye-otpechatki",
        "title": "Мастер-класс «Цианотипия: солнечные отпечатки»",
        "subtitle": "Классическая фотопечать без фотолаборатории",
        "type": EventType.masterclass,
        "date_start": dt(2026, 12, 28, 12),
        "date_end": dt(2026, 12, 28, 15),
        "age_limit": "12+",
        "cover_alt": (
            "Синие цианотипные отпечатки растений и кружева на белой бумаге"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-cianotipiya"),
            ("vk", "https://vk.com/vorota_gallery"),
        ),
        "ticket_types": [
            {
                "name": "Участник",
                "price_kopecks": 90000,
                "quantity_total": 12,
                "per_order_limit": 2,
            },
        ],
        "description_html": """
<p>Цианотипия — один из самых красивых и доступных способов печати,
изобретённый в XIX веке. На мастер-классе мы сами приготовим светочувствительный
раствор, нанесём его на бумагу, соберём композицию из растений, кружева и
прозрачных предметов и проявим отпечаток на солнечном свете.</p>
<p>Вы уйдёте с тремя авторскими работами и пониманием, как продолжить
эксперименты дома. Все материалы включены в стоимость. Мастер-класс ведёт
фотограф и педагог Ирина Соколова.</p>
<p>Группа небольшая — всего 12 человек, чтобы у каждого было время на
эксперимент. Возьмите с собой фартук или одежду, которую не жалко испачкать.
Длительность — около трёх часов.</p>
""".strip(),
    },
    {
        "slug": "muzykalnaya-gostinaya",
        "title": "Концерт «Музыкальная гостиная»",
        "subtitle": "Камерная музыка при свечах под кирпичными сводами",
        "type": EventType.concert,
        "date_start": dt(2027, 1, 10, 18),
        "date_end": dt(2027, 1, 10, 20),
        "age_limit": "12+",
        "cover_alt": (
            "Струнный квартет выступает в тёплом свете в зале со сводчатым потолком"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-muzykalnaya-gostinaya"),
            ("yandex_afisha", "https://example.com/afisha-muzykalnaya-gostinaya"),
        ),
        "ticket_types": [
            {
                "name": "Полный",
                "price_kopecks": 60000,
                "quantity_total": 60,
                "per_order_limit": 4,
            },
            {
                "name": "Льготный",
                "price_kopecks": 40000,
                "quantity_total": 60,
                "per_order_limit": 4,
            },
        ],
        "description_html": """
<p>«Музыкальная гостиная» — вечер камерной музыки в пространстве, где
акустика кирпичных сводов становится частью исполнения. В программе —
произведения Баха, Шуберта и современных композиторов в исполнении
струнного квартета «Балтика».</p>
<p>Мы поставим свечи, уберём лишний свет и оставим место для тишины между
частями. Это концерт, на котором можно забыть о времени и просто слушать.</p>
<p>Продолжительность — около двух часов с антрактом. Билеты на места в зале;
количество ограничено. Для студентов и пенсионеров действует льготный
тариф. Пожалуйста, приходите заранее, чтобы успеть занять места.</p>
""".strip(),
    },
    {
        "slug": "krasnyy-fonar",
        "title": "Гастроли спектакля «Красный фонарь»",
        "subtitle": "Театр «Ракурс» — история о памяти и свете",
        "type": EventType.theatre,
        "date_start": dt(2027, 1, 16, 19),
        "date_end": dt(2027, 1, 16, 22),
        "age_limit": "16+",
        "cover_alt": (
            "Актриса в красном платье на сцене в луче света, вокруг полумрак"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-krasny-fonar"),
        ),
        "ticket_types": [
            {
                "name": "Партер",
                "price_kopecks": 80000,
                "quantity_total": 80,
                "per_order_limit": 4,
            },
        ],
        "description_html": """
<p>Спектакль «Красный фонарь» — камерная история о женщине, которая
возвращается в город детства и пытается восстановить утраченную память.
Театр «Ракурс» соединяет драматический текст, пластику и живую музыку,
создавая почти кинематографическое действие.</p>
<p>Постановка идёт в пространстве «Ворот» впервые. Сцена и зрительный зал
находятся рядом: расстояние между актёрами и публикой минимально, поэтому
спектакль ощущается как разговор, а не как представление.</p>
<p>Продолжительность — 2 часа 20 минут с антрактом. Возрастное ограничение
16+. Билеты на партер, количество мест ограничено. Спектакль также можно
приобрести на Timepad по ссылке в карточке события.</p>
""".strip(),
    },
    {
        "slug": "tvorcheskaya-vstrecha-yuriy-chernyshov",
        "title": "Творческая встреча с фотохудожником Юрием Чернышовым",
        "subtitle": "О плёнке, городе и честном взгляде",
        "type": EventType.lecture,
        "date_start": dt(2027, 1, 9, 18),
        "date_end": dt(2027, 1, 9, 20),
        "age_limit": "12+",
        "cover_alt": (
            "Фотохудожник с плёночной камерой в мастерской среди отпечатков"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-chernyshov"),
            ("vk", "https://vk.com/vorota_gallery"),
        ),
        "ticket_types": [
            {"name": "Регистрация", "price_kopecks": 0, "quantity_total": 50},
        ],
        "description_html": """
<p>Юрий Чернышов — калининградский фотограф, чьи работы находятся в
музейных собраниях и частных коллекциях. Его интересует город, который
меняется быстрее, чем мы успеваем его запомнить: дворы, фасады, люди на
остановках, свет в окнах.</p>
<p>На встрече Юрий покажет архивные и новые снимки, расскажет о работе с
плёнкой, о том, как выбирать кадр и почему иногда нужно годами возвращаться
к одной и той же теме. Будет время для вопросов и разговора.</p>
<p>Вход свободный по предварительной регистрации: количество мест
ограничено. Встреча будет интересна и фотографам, и тем, кто просто любит
смотреть на город.</p>
""".strip(),
    },
    {
        "slug": "fotoseminar-peski-vremeni",
        "title": "Фотосеминар «Пески времени» (Балтийская коса)",
        "subtitle": "Практика пейзажной съёмки на побережье",
        "type": EventType.tour,
        "date_start": dt(2027, 2, 13, 9),
        "date_end": dt(2027, 2, 13, 18),
        "age_limit": "18+",
        "cover_alt": (
            "Дюны Балтийской косы, песок и сосны в мягком зимнем свете"
        ),
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-peski-vremeni"),
            ("kassir", "https://example.com/kassir-peski-vremeni"),
        ),
        "ticket_types": [
            {
                "name": "Участник",
                "price_kopecks": 250000,
                "quantity_total": 15,
                "per_order_limit": 2,
            },
        ],
        "description_html": """
<p>Балтийская коса зимой — место, где почти нет людей, зато есть ветер,
песок, сосны и очень много неба. На фотосеминаре мы будем учиться
пейзажной съёмке в сложных условиях: работать с низким солнцем, туманом,
длинными тенями и пустым пространством.</p>
<p>Программа включает теоретический блок в «Воротах», выезд на косу,
практику с преподавателем и разбор кадров. Пожалуйста, возьмите камеру
(подойдёт и телефон), тёплую одежду, обувь по погоде и термос.</p>
<p>Стоимость включает трансфер из Калининграда и обратно, сопровождение и
разбор работ. Группа — до 15 человек. Семинар ведёт пейзажный фотограф
Дмитрий Лебедев. Выезд в 09:00 от «Ворот».</p>
""".strip(),
    },
]

PAST_EVENTS: list[dict] = [
    {
        "slug": "noyabrskiy-kinopokaz",
        "title": "Ноябрьский кинопоказ: «Балтийский дневник»",
        "subtitle": "Документальное кино о море и людях",
        "type": EventType.other,
        "date_start": dt(2026, 11, 20, 19),
        "date_end": dt(2026, 11, 20, 21),
        "age_limit": "16+",
        "cover_alt": "Тёмный кинозал и светящийся экран с кадром моря",
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-noyabrskiy-kinopokaz"),
        ),
        "ticket_types": [
            {"name": "Входной", "price_kopecks": 50000, "quantity_total": 40},
        ],
        "description_html": """
<p>Вечер документального кино о Балтике: три коротких фильма о рыбаках,
маяках и людях, которые остаются на берегу. После показа — разговор с
режиссёрами и зрителями.</p>
<p>Показ прошёл в ноябре 2026 года в кинозале «Ворот». Спасибо всем, кто
был с нами.</p>
""".strip(),
    },
    {
        "slug": "vecher-dzhaza-v-vorotah",
        "title": "Вечер джаза в «Воротах»",
        "subtitle": "Квартет «Северный бриз» и гости",
        "type": EventType.concert,
        "date_start": dt(2026, 11, 28, 19),
        "date_end": dt(2026, 11, 28, 22),
        "age_limit": "12+",
        "cover_alt": "Саксофонист играет в тёплом свете небольшого зала",
        "external_links": external_links(
            ("timepad", "https://example.com/timepad-vecher-dzhaza"),
            ("kassir", "https://example.com/kassir-vecher-dzhaza"),
        ),
        "ticket_types": [
            {"name": "Входной", "price_kopecks": 40000, "quantity_total": 50},
        ],
        "description_html": """
<p>Вечер джаза с квартетом «Северный бриз»: стандарты, авторские пьесы и
немного импровизации. Музыканты играли в «Воротах» в ноябре 2026 года —
зал был полон, а свечи догорели быстрее, чем хотелось.</p>
<p>Спасибо всем, кто разделил с нами этот вечер. Записи и фотографии
появятся в наших социальных сетях.</p>
""".strip(),
    },
]

STATIC_PAGE_SLUGS = tuple(PAGES)


def ensure_user(
    db: Session,
    *,
    email: str,
    password: str,
    name: str,
    role: UserRole,
) -> User:
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            password_hash=hash_password(password),
            name=name,
            role=role,
            notify_email=True,
            notify_telegram=False,
        )
        db.add(user)
        db.flush()
        print(f"  + пользователь {email} ({role.value})")
        return user

    # Keep the demo credentials deterministic on repeated runs.
    user.password_hash = hash_password(password)
    user.name = name
    user.role = role
    print(f"  = пользователь {email} уже существует")
    return user


def ensure_page(db: Session, slug: str) -> None:
    page = db.scalar(select(Page).where(Page.slug == slug))
    data = PAGES[slug]
    if page is None:
        db.add(
            Page(
                slug=slug,
                title=data["title"],
                content_html=data["content_html"],
                status=PageStatus.published,
                seo_title=data["seo_title"],
                seo_description=data["seo_description"],
            )
        )
        print(f"  + страница /{slug}")
        return

    page.title = data["title"]
    page.content_html = data["content_html"]
    page.status = PageStatus.published
    page.seo_title = data["seo_title"]
    page.seo_description = data["seo_description"]
    print(f"  = страница /{slug} уже существует")


def ensure_media(db: Session, url: str, alt: str) -> None:
    if db.scalar(select(Media).where(Media.url == url)) is not None:
        return
    db.add(Media(url=url, alt=alt))


def ensure_event(db: Session, data: dict, *, past: bool = False) -> Event:
    slug = data["slug"]
    event = db.scalar(select(Event).where(Event.slug == slug))
    if event is None:
        event = Event(
            slug=slug,
            title=data["title"],
            subtitle=data.get("subtitle"),
            type=data["type"],
            description_html=data["description_html"],
            cover_url=cover_url(slug),
            gallery_urls=gallery(slug),
            venue=VENUE,
            address=ADDRESS,
            date_start=data["date_start"],
            date_end=data["date_end"],
            age_limit=data["age_limit"],
            status=EventStatus.published,
            external_links=data["external_links"],
            seo_title=f"{data['title']} — «Ворота», Калининград",
            seo_description=data.get("subtitle"),
        )
        db.add(event)
        db.flush()
        print(f"  + событие {data['title']}")
    else:
        print(f"  = событие {data['title']} уже существует")

    ensure_media(db, event.cover_url, data["cover_alt"])

    for ticket_type_data in data["ticket_types"]:
        existing = db.scalar(
            select(TicketType).where(
                TicketType.event_id == event.id,
                TicketType.name == ticket_type_data["name"],
            )
        )
        if existing is not None:
            continue
        db.add(
            TicketType(
                event_id=event.id,
                name=ticket_type_data["name"],
                price_kopecks=ticket_type_data["price_kopecks"],
                quantity_total=ticket_type_data["quantity_total"],
                per_order_limit=ticket_type_data.get("per_order_limit", 6),
                sales_start=None,
                sales_end=(
                    data["date_end"] if past else (data["date_end"] or data["date_start"])
                ),
            )
        )
    db.flush()
    return event


BUYERS = [
    ("Иван Петров", "ivan.petrov@example.com", "+7 921 100-10-01"),
    ("Елена Смирнова", "elena.smirnova@example.com", "+7 921 100-10-02"),
    ("Дмитрий Кузнецов", "dmitry.kuznetsov@example.com", "+7 921 100-10-03"),
    ("Ольга Васильева", "olga.vasilyeva@example.com", "+7 921 100-10-04"),
    ("Сергей Лебедев", "sergey.lebedev@example.com", "+7 921 100-10-05"),
    ("Анна Морозова", "anna.morozova@example.com", "+7 921 100-10-06"),
    ("Михаил Волков", "mikhail.volkov@example.com", "+7 921 100-10-07"),
    ("Татьяна Попова", "tatiana.popova@example.com", "+7 921 100-10-08"),
    ("Андрей Воробьёв", "andrey.vorobyev@example.com", "+7 921 100-10-09"),
    ("Светлана Назарова", "svetlana.nazarova@example.com", "+7 921 100-10-10"),
    ("Владимир Белов", "vladimir.belov@example.com", "+7 921 100-10-11"),
    ("Юлия Соколова", "yulia.sokolova@example.com", "+7 921 100-10-12"),
    ("Алексей Михайлов", "alexey.mikhailov@example.com", "+7 921 100-10-13"),
    ("Марина Новикова", "marina.novikova@example.com", "+7 921 100-10-14"),
    ("Денис Орлов", "denis.orlov@example.com", "+7 921 100-10-15"),
    ("Виктория Зайцева", "victoria.zaytseva@example.com", "+7 921 100-10-16"),
    ("Кирилл Павлов", "kirill.pavlov@example.com", "+7 921 100-10-17"),
    ("Людмила Козлова", "lyudmila.kozlova@example.com", "+7 921 100-10-18"),
    ("Роман Беляев", "roman.belyaev@example.com", "+7 921 100-10-19"),
    ("Дарья Орлова", "daria.orlova@example.com", "+7 921 100-10-20"),
]


def seed_orders(
    db: Session,
    *,
    demo_user: User,
    admin_user: User,
    upcoming: list[Event],
    past: list[Event],
) -> None:
    rng = random.Random(20261215)
    now = utcnow()

    paid_events = [
        event
        for event in upcoming
        if event.ticket_types and any(ticket.price_kopecks > 0 for ticket in event.ticket_types)
    ]
    free_events = [
        event
        for event in upcoming
        if event.ticket_types and any(ticket.price_kopecks == 0 for ticket in event.ticket_types)
    ]

    plans: list[str] = (
        ["paid"] * 22
        + ["used"] * 8
        + ["pending"] * 5
        + ["canceled"] * 4
        + ["expired"] * 1
    )
    rng.shuffle(plans)

    # Track how many seats the demo data consumes so capacities are respected.
    usage: dict[int, int] = {}

    for index, plan in enumerate(plans, start=1):
        number = f"VR-SEED-{index:04d}"
        if db.scalar(select(Order.id).where(Order.number == number)) is not None:
            continue

        if plan == "used":
            event = rng.choice(past)
        elif plan == "paid" and free_events and rng.random() < 0.22:
            event = rng.choice(free_events)
        else:
            event = rng.choice(paid_events)

        candidates: list[TicketType] = []
        for ticket_type in event.ticket_types:
            if (
                plan in {"paid", "used"}
                and ticket_type.price_kopecks == 0
                and not free_events
            ):
                continue
            if plan in {"pending", "expired", "canceled"} and ticket_type.price_kopecks == 0:
                continue
            used = usage.get(ticket_type.id, 0)
            capacity = ticket_type.quantity_total or 1000
            if capacity - used < 3:
                continue
            candidates.append(ticket_type)

        if not candidates:
            event = rng.choice(paid_events)
            candidates = [
                ticket
                for ticket in event.ticket_types
                if (ticket.quantity_total or 1000) - usage.get(ticket.id, 0) >= 3
            ]

        ticket_type = rng.choice(candidates)
        quantity = rng.randint(1, min(3, ticket_type.per_order_limit))
        usage[ticket_type.id] = usage.get(ticket_type.id, 0) + quantity

        if plan in {"pending", "expired"}:
            created_at = now - timedelta(minutes=rng.randint(2, 12))
        elif plan == "canceled":
            created_at = now - timedelta(days=rng.randint(0, 9), hours=rng.randint(0, 8))
        elif event in past:
            created_at = event.date_start - timedelta(
                days=rng.randint(1, 5), hours=rng.randint(0, 8)
            )
            created_at = max(created_at, now - timedelta(days=29))
        else:
            created_at = now - timedelta(
                days=rng.randint(0, 28),
                hours=rng.randint(0, 23),
                minutes=rng.randint(0, 59),
            )
            created_at = min(created_at, now - timedelta(minutes=20))

        if index % 4 == 0:
            buyer_name, buyer_email, buyer_phone = (
                "Демо Пользователь",
                DEMO_EMAIL,
                "+7 921 000-00-00",
            )
            user_id: int | None = demo_user.id
        else:
            buyer_name, buyer_email, buyer_phone = BUYERS[(index - 1) % len(BUYERS)]
            user_id = None

        total = ticket_type.price_kopecks * quantity
        order = Order(
            number=number,
            user_id=user_id,
            event_id=event.id,
            items=[
                {
                    "ticket_type_id": ticket_type.id,
                    "name": ticket_type.name,
                    "quantity": quantity,
                    "price_kopecks": ticket_type.price_kopecks,
                }
            ],
            total_kopecks=total,
            status=OrderStatus.pending,
            buyer_name=buyer_name,
            buyer_email=buyer_email,
            buyer_phone=buyer_phone,
            consent_at=created_at,
            guest_token=f"seed-{number.lower()}-{secrets.token_hex(6)}",
            created_at=created_at,
        )

        if plan == "pending":
            order.status = OrderStatus.pending
            order.payment_provider = PaymentProvider.mock
            order.payment_id = f"seed-mock-{index:04d}"
            order.confirmation_url = (
                f"http://localhost:8000/api/v1/payments/mock/{order.payment_id}"
            )
            order.expires_at = created_at + timedelta(minutes=15)
            ticket_type.quantity_reserved += quantity
        elif plan == "expired":
            order.status = OrderStatus.expired
            order.payment_provider = PaymentProvider.mock
            order.payment_id = f"seed-expired-{index:04d}"
            order.expires_at = None
        elif plan == "canceled":
            order.status = OrderStatus.canceled
            order.payment_provider = PaymentProvider.mock
            order.payment_id = f"seed-canceled-{index:04d}"
        else:
            order.status = OrderStatus.paid
            order.paid_at = created_at + timedelta(minutes=rng.randint(5, 90))
            order.expires_at = None
            if total > 0:
                order.payment_provider = PaymentProvider.mock
                order.payment_id = f"seed-paid-{index:04d}"
                order.confirmation_url = (
                    f"http://localhost:8000/api/v1/payments/mock/{order.payment_id}"
                )
            ticket_type.quantity_sold += quantity

        db.add(order)
        db.flush()

        if plan in {"paid", "used"}:
            for _ in range(quantity):
                ticket = Ticket(
                    order_id=order.id,
                    event_id=event.id,
                    ticket_type_id=ticket_type.id,
                    code=secrets.token_urlsafe(24),
                    holder_name=buyer_name,
                    status=TicketStatus.issued,
                )
                if plan == "used":
                    ticket.status = TicketStatus.used
                    ticket.used_at = event.date_start + timedelta(
                        minutes=rng.randint(0, 90)
                    )
                    ticket.used_by_admin_id = admin_user.id
                db.add(ticket)

    print("  = демо-заказы обработаны (существующие пропущены)")


def main() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        try:
            print("Пользователи:")
            admin_user = ensure_user(
                db,
                email=ADMIN_EMAIL,
                password=ADMIN_PASSWORD,
                name="Администратор «Ворот»",
                role=UserRole.admin,
            )
            demo_user = ensure_user(
                db,
                email=DEMO_EMAIL,
                password=DEMO_PASSWORD,
                name="Демо-пользователь",
                role=UserRole.visitor,
            )

            print("Статические страницы:")
            for slug in STATIC_PAGE_SLUGS:
                ensure_page(db, slug)

            print("Будущие события:")
            upcoming = [ensure_event(db, data) for data in EVENTS]

            print("Прошедшие события:")
            past = [ensure_event(db, data, past=True) for data in PAST_EVENTS]

            print("Демо-заказы:")
            seed_orders(
                db,
                demo_user=demo_user,
                admin_user=admin_user,
                upcoming=upcoming,
                past=past,
            )

            db.commit()
        except Exception:
            db.rollback()
            raise

    with SessionLocal() as db:
        users = db.query(User).count()
        events = db.query(Event).count()
        orders = db.query(Order).count()
        tickets = db.query(Ticket).count()
        pages = db.query(Page).count()
        print(
            "Готово: "
            f"{users} пользователей, {events} событий, "
            f"{orders} заказов, {tickets} билетов, {pages} страниц."
        )
        print(f"Админ: {ADMIN_EMAIL} / {ADMIN_PASSWORD}")
        print(f"Демо:  {DEMO_EMAIL} / {DEMO_PASSWORD}")


if __name__ == "__main__":
    main()
