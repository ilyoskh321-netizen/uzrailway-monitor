# Развёртывание UzRailway Monitor на GitHub Pages + GitHub Actions

Эта инструкция позволяет бесплатно опубликовать сайт на **GitHub Pages** и автоматически обновлять `results.json` через **GitHub Actions** по расписанию (без запуска `start.bat` на своём компьютере).

> **Важно:** прямые запросы к `eticket.uzrailpass.uz` с серверов GitHub Actions также блокируются антибот-проверкой (`403 RISK_FLOW_REQUIRED`). Скрипт не обходит защиту:
> - если Secret `UZRAILWAY_API_URL` **не задан** — workflow работает в **демо-режиме** и генерирует тестовый `results.json`;
> - когда у вас появится **официальный B2B/партнёрский API**, просто добавьте его URL и ключ в **GitHub Secrets**.

---

## 1. Создайте репозиторий и загрузите файлы

Создайте новый репозиторий на GitHub (например, `uzrailway-monitor`) с веткой `main`.

### Вариант А — через веб-интерфейс GitHub (если Git не установлен)
1. На странице пустого репозитория нажмите **uploading an existing file**.
2. Перетащите содержимое папки `uzrailway-monitor` (кроме `data/state.json`), убедившись, что загрузились:
   - `public/` (`index.html`, `styles.css`, `app.js`, `results.json`)
   - `config/watches.json`
   - `scripts/check-tickets.mjs`
   - `.github/workflows/deploy-pages.yml`
   - `.github/workflows/check-tickets.yml`
   - `.gitignore`, `server.ps1`, `start.bat`, `README.md`, `GITHUB_SETUP.md`
3. *Примечание:* скрытую папку `.github` браузер иногда пропускает при перетаскивании. Если её нет в репозитории, создайте оба файла вручную через **Add file → Create new file** и скопируйте туда содержимое `.github/workflows/deploy-pages.yml` и `.github/workflows/check-tickets.yml`.

### Вариант Б — через Git (если установите Git)
```bash
git init -b main
git add .
git commit -m "Initial commit: UzRailway Monitor with GitHub Pages & Actions"
git remote add origin https://github.com/<ВАШ_ЛОГИН>/uzrailway-monitor.git
git push -u origin main
```

---

## 2. Включите GitHub Pages

1. Откройте репозиторий → **Settings** → **Pages** (в левом меню).
2. В разделе **Build and deployment → Source** выберите **`GitHub Actions`** (не *Deploy from a branch*!).
3. После первого запуска workflow сайт станет доступен по адресу:
   ```text
   https://<ВАШ_ЛОГИН>.github.io/uzrailway-monitor/
   ```

---

## 3. Настройте список маршрутов для проверки

Отредактируйте файл `config/watches.json` прямо на GitHub (кнопка редактирования ✏️):

```json
[
  {
    "id": "watch-tash-sam",
    "depCode": "2900000",
    "depName": "Ташкент (Центральный)",
    "arvCode": "2900700",
    "arvName": "Самарканд",
    "date": "2026-12-22",
    "carType": "any",
    "minSeats": 1,
    "enabled": true
  }
]
```

После сохранения коммита автоматически запустится `Deploy GitHub Pages` и обновит `results.json`.

---

## 4. Настройте GitHub Secrets (для официального API)

Перейдите в **Settings → Secrets and variables → Actions → New repository secret**.

| Имя Secret | Обязательно | Описание |
|---|---|---|
| `UZRAILWAY_MODE` | Нет | `demo` или `custom_api`. Если не задано: при наличии `UZRAILWAY_API_URL` используется `custom_api`, иначе `demo`. |
| `UZRAILWAY_API_URL` | Для реального API | URL вашего официального/B2B эндпоинта. Можно использовать `{{depCode}}`, `{{arvCode}}`, `{{date}}`. |
| `UZRAILWAY_API_METHOD` | Нет | `POST` (по умолчанию) или `GET`. |
| `UZRAILWAY_API_AUTH_HEADER` | Нет | Имя заголовка авторизации (по умолчанию `Authorization`). |
| `UZRAILWAY_API_AUTH_VALUE` | Нет | Значение токена/ключа (например, `Bearer ваш_ключ` или API-ключ). |
| `UZRAILWAY_API_EXTRA_HEADERS` | Нет | Доп. заголовки, по одному на строку в формате `Name: Value`. |
| `UZRAILWAY_API_BODY_TEMPLATE` | Нет | Шаблон JSON-тела для `POST`. По умолчанию `{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}`. |
| `UZRAILWAY_API_TIMEOUT_SEC` | Нет | Таймаут запроса в секундах (от `3` до `60`, по умолчанию `15`). |

---

## 5. Ручной запуск и расписание

1. Перейдите во вкладку **Actions** вашего репозитория.
2. Выберите **`Check Tickets & Deploy Pages`**.
3. Нажмите **Run workflow** — можно выбрать `demo`, `custom_api` или оставить пустым (автовыбор по Secrets).
4. По расписанию workflow запускается **каждые 30 минут** (`*/30 * * * *`). При необходимости измените строку `cron:` в `.github/workflows/check-tickets.yml`.
5. *Совет:* на бесплатных публичных/приватных репозиториях GitHub автоматически отключает `schedule`, если в репозитории не было коммитов более 60 дней — в таком случае просто снова включите workflow во вкладке Actions.
6. *Совет:* чтобы не засорять историю git, workflow публикует свежий `results.json` **напрямую в GitHub Pages** без лишних коммитов в `main`.

---

## 6. Использование на сайте

На открытом сайте (`*.github.io`):
- Режим **GitHub Actions (results.json)** автоматически включается при первом открытии, если `results.json` уже заполнен.
- Во вкладке **«Источник данных и API»** доступны кнопки **«Обновить из results.json»** и **«Подтянуть маршруты»**.
- При появлении новых мест в очередном обновлении `results.json` сработают **уведомления в браузере** и **звуковой сигнал** (если вкладка открыта).
