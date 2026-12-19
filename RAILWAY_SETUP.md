# Подключение UzRailway Monitor на Railway.com

Этот репозиторий готов к развёртыванию на **Railway** (`https://railway.com/`) как полноценный веб-сервер (Node.js 20+, без внешних зависимостей).

> **Важно:** [railway.com](https://railway.com/) — это облачный хостинг (PaaS), а не сайт железных дорог Узбекистана (`eticket.uzrailpass.uz`).
> - Размещение на Railway даёт **живой backend-сервер** (`https://<app>.up.railway.app`): любые маршруты проверяются сразу, состояние сохраняется, а ключи API хранятся в защищённых Variables.
> - Прямые запросы к `eticket.uzrailpass.uz` по-прежнему закрыты антибот-проверкой (`403 RISK_FLOW_REQUIRED`) — сервер честно возвращает статус `blocked` и **не обходит защиту**. Для реальных билетов нужен официальный B2B/партнёрский API-ключ.

## Как подключить за 2 минуты

1. Откройте [railway.com](https://railway.com/) и войдите через GitHub.
2. Нажмите **New Project → Deploy from GitHub repo**.
3. Выберите репозиторий **`ilyoskh321-netizen/uzrailway-monitor`**.
4. Railway автоматически прочитает `package.json` и `railway.json`, запустит `npm start` (`node backend/server.mjs`) и проверит `/api/health`.
5. Откройте вкладку **Settings → Networking → Generate Domain**, чтобы получить публичную ссылку вида `https://uzrailway-monitor-production.up.railway.app`.

## Переменные окружения (Variables) — по желанию

Чтобы подключить официальный партнёрский API, добавьте переменные во вкладке **Variables** сервиса на Railway:

| Переменная | Описание |
|---|---|
| `UZRAILWAY_MODE` | `demo` или `custom_api` (автовыбор: если задан `UZRAILWAY_API_URL`, включается `custom_api`). |
| `UZRAILWAY_API_URL` | URL официального/B2B API (поддерживаются `{{depCode}}`, `{{arvCode}}`, `{{date}}`). |
| `UZRAILWAY_API_METHOD` | `POST` (по умолчанию) или `GET`. |
| `UZRAILWAY_API_AUTH_HEADER` | Имя заголовка авторизации (по умолчанию `Authorization`). |
| `UZRAILWAY_API_AUTH_VALUE` | Токен/API-ключ (хранится только на сервере, в браузер не передаётся). |
| `UZRAILWAY_API_EXTRA_HEADERS` | Доп. заголовки, по одному на строку (`Name: Value`). |
| `UZRAILWAY_API_BODY_TEMPLATE` | Шаблон JSON-тела для `POST`. |
| `UZRAILWAY_API_TIMEOUT_SEC` | Таймаут в секундах (`3`–`60`, по умолчанию `15`). |
| `DATA_DIR` | Путь для `state.json` (если подключён Railway Volume, например `/data`). |

## Совместимость с GitHub Pages

Репозиторий одновременно работает:
- на **Railway.com** — как живой сайт + Node.js API-сервер (`/api/health`, `/api/state`, `/api/check`, `/api/reset`);
- на **GitHub Pages** — как статический сайт с автообновлением `results.json` через GitHub Actions;
- **локально** — через `start.bat` / `server.ps1`.
