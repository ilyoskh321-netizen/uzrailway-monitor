# UzRailway Monitor

Локальный сайт для периодического мониторинга ж/д билетов по Узбекистану. Работает на чистом **HTML / CSS / JS** и встроенном **PowerShell-сервере** (`server.ps1`), поэтому **не требует установки Node.js или Python**.

## Важное ограничение по UzRailway

- Старый адрес `eticket.railway.uz` перенаправляет на `https://eticket.uzrailpass.uz/ru/home`.
- У АО «O'zbekiston temir yo'llari» нет публичного открытого REST API для сторонних разработчиков.
- Прямой запрос к внутреннему эндпоинту `/api/v3/handbook/trains/list` возвращает `HTTP 403` с кодом `RISK_FLOW_REQUIRED` (антибот-проверка).
- Этот проект **не обходит** антибот-защиту или капчу. Он поддерживает:
  1. **Демо-режим** — реалистичная симуляция поездов (`Afrosiyob`, `Sharq`, скорый) с появлением/исчезновением мест и кнопкой «Симулировать места».
  2. **Подключаемый API-адаптер** — проксирование запросов к вашему официальному B2B/партнёрскому API.
  3. **Прямые ссылки** на `https://eticket.uzrailpass.uz/ru/home` в каждой карточке маршрута.

Для получения официального партнёрского API можно обратиться в поддержку UzRailway: `e-ticket@railway.uz` или `support@railway.uz`.

## Быстрый запуск

1. Запустите файл **`start.bat`** двойным кликом.
2. В браузере автоматически откроется `http://127.0.0.1:8765/`.
3. Для остановки закройте окно PowerShell или нажмите `Ctrl+C`.

Либо из PowerShell:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\server.ps1
```

## Возможности

- Добавление и удаление маршрутов (откуда, куда, дата, тип вагона, минимум мест, интервал проверки).
- Встроенный справочник основных станций Узбекистана (ориентировочные коды Экспресс-3) + ручной ввод кода любой станции.
- Таймер обратного отсчёта до следующей проверки и глобальная пауза/запуск автопроверки.
- Уведомления в браузере (Notification API) и звуковой сигнал (Web Audio API: вокзальный перезвон, двойной сигнал или мягкий импульс) при появлении подходящих мест.
- Сохранение маршрутов, настроек и журнала проверок в `data/state.json` (и в `localStorage` при открытии без сервера).
- Журнал последних 100 проверок с фильтром по статусу.

## Публикация на GitHub Pages и Railway.com

- **GitHub Pages + GitHub Actions** (`results.json` по расписанию): [GITHUB_SETUP.md](GITHUB_SETUP.md).
- **Railway.com** (живой Node.js backend-сервер `backend/server.mjs`): [RAILWAY_SETUP.md](RAILWAY_SETUP.md).

## Структура проекта

```text
uzrailway-monitor/
├── .github/workflows/
│   ├── deploy-pages.yml   # Проверка JS, генерация results.json и деплой на Pages
│   └── check-tickets.yml  # Периодическая проверка (cron каждые 30 мин)
├── backend/
│   └── server.mjs         # Node.js 20+ сервер для Railway.com (zero deps)
├── config/
│   └── watches.json       # Маршруты для проверки в GitHub Actions
├── scripts/
│   └── check-tickets.mjs  # Скрипт проверки (Node 20+, без зависимостей)
├── package.json           # Точка входа npm start для Railway.com
├── railway.json           # Конфигурация сборки/деплоя и healthcheck Railway
├── start.bat              # Запуск локального сервера и открытие браузера
├── server.ps1             # Локальный HTTP-сервер (127.0.0.1:8765) и API-адаптер
├── data/
│   └── state.json         # Создаётся автоматически при локальном запуске
└── public/
    ├── index.html         # Интерфейс приложения
    ├── styles.css         # Стили и адаптивная вёрстка
    ├── app.js             # Планировщик, results.json, уведомления, звук
    └── results.json       # Снапшот проверок для GitHub Pages
```
