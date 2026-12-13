# DDoS-защита и читаемость сайта для AI

План для `https://stroyka26.pro`.

## Главный принцип

Код приложения может ограничить спам, ботов и частые запросы, но настоящий DDoS нужно гасить до сервера: DNS/CDN/WAF, Nginx rate limit, firewall и мониторинг. Если атака дошла до Python-приложения, сервер уже тратит ресурсы.

## Что уже есть

- `/robots.txt` разрешает индексировать публичную главную страницу и закрывает приватные ERP-разделы.
- `/sitemap.xml` отдает публичный URL.
- `/sitemap.xml` включает статические публичные страницы `/features.html`, `/project-catalog.html`, `/contacts.html`, `/privacy.html`, `/terms.html`.
- В `index.html` есть SEO, Open Graph и Twitter meta.
- В `index.html` добавлены JSON-LD данные `Organization`, `WebSite`, `LocalBusiness`, `Service`, `ItemList` и `FAQPage`.
- `/llms.txt` дает AI-агентам короткое структурированное описание продукта.
- Статические публичные HTML-страницы дают поисковикам и AI-агентам читаемый текст без входа в ERP, включая каталог 15 направлений и 45 стартовых проектных карточек.
- Проектные строки в `/project-catalog.html` ведут на deep-link главной страницы `/?project=CODE#projects`, чтобы пользователь, поисковик или AI-агент мог открыть конкретную интерактивную карточку.
- `/project-catalog.html` показывает в каждой проектной строке площадь, этажность/формат, краткую планировку и состав визуалов, поэтому статическая страница остается полезной без загрузки React.
- `/project-catalog.json` отдает тот же каталог в машинно-читаемом формате: направления, preview-картинки, проектные коды, статус `Проект-идея / пример для расчета`, площадь, этажность/формат, планировки, состав визуалов, полный `media[]` по каждому проекту и deep-link URL; `/project-catalog.html` дополнительно содержит JSON-LD `ItemList` на 45 проектов с изображениями и статусом проектного примера.
- Каталог дополнительно проверяется локальным smoke: React-данные, статический HTML и проектные медиа должны совпадать перед деплоем.
- `/login` защищен блокировкой после неудачных попыток.
- `/site/leads` фиксирует IP, User-Agent, referrer, UTM и имеет защиту от повторной заявки.
- Подготовлен `ops-nginx-stroyka-public-api.conf` для backend-маршрутов публичного сайта.
- `npm run smoke:public-api` проверяет, что публичные API не отдаются как React `index.html`.

## Наблюдения production — 02.11.2026

- DNS `stroyka26.pro` разрешился в IP сервера `147.45.237.127`; HTTPS-ответ пришёл от `nginx/1.24.0 (Ubuntu)`. В проверенных ответах не обнаружены заголовки CDN/WAF-прокси.
- Это указывает, что запросы, вероятно, приходят прямо на origin; по внешнему запросу нельзя проверить сетевую DDoS-фильтрацию Timeweb.
- Сертификат Let's Encrypt действителен до 14.12.2026.
- Фактические Nginx rate limits и firewall на сервере не проверены: для этого нужен read-only осмотр конфигурации на сервере. Не применять приведённый ниже пример поверх production без такой сверки.

**Остаётся:** в панели Timeweb проверить подключённую защиту от DDoS и её профиль, затем сверить Nginx limits, firewall и разрешённые origin-адреса. Пока CDN не обнаружен, правила ограничения доступа только для CDN не применять.

## Что включить перед рекламой

1. Включить защиту на уровне провайдера или CDN/WAF.

   Минимальный вариант: защита от DDoS у хостинга/провайдера. Хороший вариант: CDN/WAF перед сервером, чтобы внешний трафик сначала проходил фильтр, а не сразу попадал на `147.45.237.127`.

2. Ограничить прямой доступ к origin-серверу.

   Если сайт стоит за CDN/WAF, Nginx должен принимать публичный трафик только от адресов CDN/WAF. Иначе атакующий сможет обойти CDN и бить напрямую по IP сервера.

3. Добавить Nginx rate limit.

   Пример нужно аккуратно совместить с текущим `/etc/nginx/sites-enabled/stroyka`, а не вставлять вслепую.

```nginx
# В http {} блоке nginx.conf
limit_req_zone $binary_remote_addr zone=login_limit:10m rate=10r/m;
limit_req_zone $binary_remote_addr zone=lead_limit:10m rate=5r/m;
limit_req_zone $binary_remote_addr zone=workflow_limit:10m rate=30r/m;
limit_conn_zone $binary_remote_addr zone=conn_limit:10m;

# В server {} сайта
limit_conn conn_limit 128;
client_max_body_size 25m;
client_body_timeout 15s;
keepalive_timeout 20s;

location = /login {
    limit_req zone=login_limit burst=10 nodelay;
    proxy_pass http://127.0.0.1:8001;
}

location = /site/leads {
    limit_req zone=lead_limit burst=5 nodelay;
    proxy_pass http://127.0.0.1:8001;
}

location = /site/lead-files {
    limit_req zone=lead_limit burst=10 nodelay;
    client_max_body_size 11m;
    proxy_pass http://127.0.0.1:8001;
}

location = /site/pricing {
    limit_req zone=lead_limit burst=20 nodelay;
    proxy_pass http://127.0.0.1:8001;
}

location = /site/projects {
    limit_req zone=lead_limit burst=20 nodelay;
    proxy_pass http://127.0.0.1:8001;
}

location ^~ /site-price-rules {
    limit_req zone=login_limit burst=20 nodelay;
    proxy_pass http://127.0.0.1:8001;
}

location ~ ^/(workflow|telegram)/ {
    limit_req zone=workflow_limit burst=20 nodelay;
    proxy_pass http://127.0.0.1:8001;
}
```

При проверке 20.09.2026 прежний порог `30` вызывал реальные HTTP 429 при
обычной загрузке ERP: журнал Nginx фиксировал `limiting connections by zone
"conn_limit"`. В HTTP/2 каждый одновременно обрабатываемый запрос считается
отдельным соединением ([документация Nginx](https://nginx.org/en/docs/http/ngx_http_limit_conn_module.html)).
Загрузка приложения делает около 60 запросов. Порог `128` оставляет ограничение
на IP и запас для обычной загрузки; это не гарантия работы любого количества
пользователей за общим NAT. Ограничения входа, публичных форм и дорогих
операций сохраняются отдельно.

После изменения:

```bash
nginx -t && systemctl reload nginx
npm run smoke:public-api
STRICT=1 npm run smoke:ops-prod
```

4. Для формы заявки добавить усиление, если начнется спам:

- скрытое honeypot-поле;
- задержка перед отправкой;
- captcha только при подозрительной активности;
- отдельный лимит по IP и телефону/email.

5. Для загрузок и workflow:

- оставить токены и авторизацию;
- ограничить размер файлов;
- хранить тяжелые файлы в S3;
- не запускать распознавание без явного действия пользователя.
- смотреть `/system-status`: там показываются ошибки API/frontend, локальные uploads и последний backup.

## Читаемость для AI и поиска

Сейчас сайт читаемый для AI-агентов на базовом уровне:

- `robots.txt` говорит, что можно читать;
- `sitemap.xml` показывает публичный URL;
- `llms.txt` объясняет продукт простым текстом;
- JSON-LD объясняет тип сайта и приложения;
- meta-теги дают описание для поисковиков и мессенджеров.

Ограничение: приложение на React рендерится на клиенте. Некоторые поисковые и AI-роботы читают такой сайт хуже, чем обычный статический HTML.

## Следующий уровень

Если нужен ещё более сильный SEO/AI-поиск, следующий шаг — SSR/prerender:

- `/` можно отдать как заранее сгенерированный HTML-лендинг с текстом, блоками, FAQ и формой заявки;
- ERP после входа остается React-приложением;
- приватные маршруты остаются закрытыми в `robots.txt`;
- sitemap уже расширен публичными HTML-страницами.

Это лучше, чем открывать рабочую ERP поисковикам.

## Переключатель ИИ компании

При подготовке конфигурации перенесите из `ops-nginx-stroyka-public-api.conf`
точный блок `location = /company/ai-feature` рядом с `/site/pricing`.
Если блок уже установлен вручную, оставьте одну копию. Проверьте конфигурацию
командой `nginx -t`. На тестовом стенде запрос с авторизацией должен возвращать
JSON с состоянием ИИ. HTML главной страницы означает, что запрос попал в клиентский маршрут.
