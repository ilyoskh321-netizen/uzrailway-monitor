import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'config', 'watches.json');
const outputPath = path.join(rootDir, 'public', 'results.json');

const DEFAULT_BODY_TEMPLATE = '{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}';

function readWatches() {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Файл конфигурации не найден: ${configPath}`);
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('config/watches.json должен содержать JSON-массив маршрутов.');
  }
  return parsed.filter((w) => w && w.enabled !== false);
}

function resolveMode() {
  const explicit = (process.env.UZRAILWAY_MODE || '').trim().toLowerCase();
  const hasUrl = Boolean((process.env.UZRAILWAY_API_URL || '').trim());
  if (explicit === 'custom_api' || explicit === 'api') return 'custom_api';
  if (explicit === 'demo') return 'demo';
  return hasUrl ? 'custom_api' : 'demo';
}

function parseExtraHeaders(raw) {
  const headers = {};
  if (!raw) return headers;
  for (const line of String(raw).split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) headers[key] = val;
  }
  return headers;
}

function normalizeTrains(rawJson) {
  let candidates = [];
  if (Array.isArray(rawJson)) {
    candidates = rawJson;
  } else if (Array.isArray(rawJson?.trains)) {
    candidates = rawJson.trains;
  } else if (Array.isArray(rawJson?.data)) {
    candidates = rawJson.data;
  } else if (Array.isArray(rawJson?.data?.directions?.forward?.trains)) {
    candidates = rawJson.data.directions.forward.trains;
  } else if (Array.isArray(rawJson?.data?.trains)) {
    candidates = rawJson.data.trains;
  } else if (Array.isArray(rawJson?.response)) {
    candidates = rawJson.response;
  } else if (Array.isArray(rawJson?.response?.directions?.forward?.trains)) {
    candidates = rawJson.response.directions.forward.trains;
  } else if (Array.isArray(rawJson?.response?.trains)) {
    candidates = rawJson.response.trains;
  } else if (Array.isArray(rawJson?.directions?.forward?.trains)) {
    candidates = rawJson.directions.forward.trains;
  }

  return candidates
    .filter(Boolean)
    .map((t) => {
      const rawCars = Array.isArray(t.cars)
        ? t.cars
        : Array.isArray(t.carriages)
          ? t.carriages
          : Array.isArray(t.tariffs)
            ? t.tariffs
            : [];

      const cars = rawCars.filter(Boolean).map((c) => {
        const type = String(c.type ?? c.className ?? c.name ?? 'Вагон');
        const freeSeats = Number(c.freeSeats ?? c.seats ?? c.availableSeats ?? c.count ?? 0) || 0;
        let price = 0;
        if (Array.isArray(c.tariffs) && c.tariffs.length > 0 && c.tariffs[0]?.tariff != null) {
          price = Number(c.tariffs[0].tariff) || 0;
        } else {
          price = Number(c.price ?? c.tariff ?? 0) || 0;
        }
        return { type, freeSeats, price: Math.round(price) };
      });

      return {
        number: String(t.number ?? t.trainNumber ?? '—'),
        brand: String(t.brand ?? t.name ?? t.type ?? 'Поезд'),
        depTime: String(t.departureDate ?? t.depTime ?? t.departureTime ?? '—'),
        arvTime: String(t.arrivalDate ?? t.arvTime ?? t.arrivalTime ?? '—'),
        duration: String(t.timeOnWay ?? t.duration ?? ''),
        cars
      };
    });
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function checkDemo(watch) {
  const roll = randomInt(0, 99);
  const hasAfro = roll >= 60;
  const hasSharq = roll >= 45;
  const hasNight = roll >= 50;

  return {
    id: watch.id,
    depCode: String(watch.depCode),
    depName: String(watch.depName || watch.depCode),
    arvCode: String(watch.arvCode),
    arvName: String(watch.arvName || watch.arvCode),
    date: String(watch.date),
    carType: String(watch.carType || 'any'),
    minSeats: Math.max(1, Number(watch.minSeats) || 1),
    checkedAt: new Date().toISOString(),
    source: 'demo',
    status: 'ok',
    httpCode: 200,
    message: 'Демо-проверка выполнена через GitHub Actions.',
    trains: [
      {
        number: '760Ф',
        brand: 'Afrosiyob',
        depTime: '07:28',
        arvTime: '09:41',
        duration: '2 ч 13 мин',
        cars: [
          { type: 'Эконом', freeSeats: hasAfro ? randomInt(1, 8) : 0, price: 250000 },
          { type: 'Бизнес', freeSeats: hasAfro && Math.random() > 0.45 ? randomInt(1, 4) : 0, price: 390000 },
          { type: 'VIP', freeSeats: 0, price: 560000 }
        ]
      },
      {
        number: '012Ф',
        brand: 'Sharq',
        depTime: '09:00',
        arvTime: '12:20',
        duration: '3 ч 20 мин',
        cars: [
          { type: 'Сидячий', freeSeats: hasSharq ? randomInt(1, 12) : 0, price: 145000 },
          { type: 'Купе', freeSeats: hasSharq && Math.random() > 0.6 ? randomInt(1, 5) : 0, price: 210000 }
        ]
      },
      {
        number: '058Ф',
        brand: 'Скорый',
        depTime: '21:10',
        arvTime: '01:05',
        duration: '3 ч 55 мин',
        cars: [
          { type: 'Плацкарт', freeSeats: hasNight ? randomInt(1, 10) : 0, price: 128000 },
          { type: 'Купе', freeSeats: hasNight && Math.random() > 0.5 ? randomInt(1, 6) : 0, price: 195000 },
          { type: 'СВ', freeSeats: 0, price: 365000 }
        ]
      }
    ]
  };
}

async function checkCustomApi(watch) {
  const apiUrl = (process.env.UZRAILWAY_API_URL || '').trim();
  const baseResult = {
    id: watch.id,
    depCode: String(watch.depCode),
    depName: String(watch.depName || watch.depCode),
    arvCode: String(watch.arvCode),
    arvName: String(watch.arvName || watch.arvCode),
    date: String(watch.date),
    carType: String(watch.carType || 'any'),
    minSeats: Math.max(1, Number(watch.minSeats) || 1),
    checkedAt: new Date().toISOString(),
    source: 'custom_api'
  };

  if (!apiUrl || !/^https?:\/\//i.test(apiUrl)) {
    return {
      ...baseResult,
      status: 'error',
      httpCode: 0,
      message: 'Secret UZRAILWAY_API_URL не задан или не начинается с http(s)://.',
      trains: []
    };
  }

  const method = ((process.env.UZRAILWAY_API_METHOD || 'POST').trim().toUpperCase() === 'GET') ? 'GET' : 'POST';
  const timeoutSec = Math.min(60, Math.max(3, Number(process.env.UZRAILWAY_API_TIMEOUT_SEC) || 15));
  const finalUrl = apiUrl
    .replaceAll('{{depCode}}', encodeURIComponent(baseResult.depCode))
    .replaceAll('{{arvCode}}', encodeURIComponent(baseResult.arvCode))
    .replaceAll('{{date}}', encodeURIComponent(baseResult.date));

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'UzRailwayMonitor-GitHubActions/1.0',
    ...parseExtraHeaders(process.env.UZRAILWAY_API_EXTRA_HEADERS)
  };

  const authHeader = (process.env.UZRAILWAY_API_AUTH_HEADER || 'Authorization').trim();
  const authValue = (process.env.UZRAILWAY_API_AUTH_VALUE || '').trim();
  if (authHeader && authValue) {
    headers[authHeader] = authValue;
  }

  const fetchOpts = {
    method,
    headers,
    signal: AbortSignal.timeout(timeoutSec * 1000)
  };

  if (method === 'POST') {
    const tpl = (process.env.UZRAILWAY_API_BODY_TEMPLATE || '').trim() || DEFAULT_BODY_TEMPLATE;
    headers['Content-Type'] = headers['Content-Type'] || 'application/json; charset=utf-8';
    fetchOpts.body = tpl
      .replaceAll('{{depCode}}', baseResult.depCode)
      .replaceAll('{{arvCode}}', baseResult.arvCode)
      .replaceAll('{{date}}', baseResult.date)
      .replaceAll('{{depName}}', baseResult.depName)
      .replaceAll('{{arvName}}', baseResult.arvName);
  }

  let response;
  let text = '';
  try {
    response = await fetch(finalUrl, fetchOpts);
    text = await response.text();
  } catch (err) {
    return {
      ...baseResult,
      status: 'error',
      httpCode: 0,
      message: `Ошибка соединения с API: ${err.message}`,
      trains: []
    };
  }

  if (response.status === 403 || text.includes('RISK_FLOW_REQUIRED')) {
    return {
      ...baseResult,
      status: 'blocked',
      httpCode: response.status,
      message: `API вернул HTTP ${response.status} (антибот/ограничение доступа). Обход защиты отключён — используйте официальный B2B-ключ.`,
      trains: []
    };
  }

  if (!response.ok) {
    return {
      ...baseResult,
      status: 'error',
      httpCode: response.status,
      message: `API вернул ошибку HTTP ${response.status}.`,
      trains: []
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ...baseResult,
      status: 'error',
      httpCode: response.status,
      message: `Ответ API не является корректным JSON (HTTP ${response.status}).`,
      trains: []
    };
  }

  if (parsed?.parameters?.riskCode) {
    return {
      ...baseResult,
      status: 'blocked',
      httpCode: response.status,
      message: `Сервер потребовал проверку доступа (${parsed.parameters.riskCode}). Обход защиты отключён.`,
      trains: []
    };
  }

  const trains = normalizeTrains(parsed);
  return {
    ...baseResult,
    status: 'ok',
    httpCode: response.status,
    message: `Получено поездов от API: ${trains.length}`,
    trains
  };
}

async function main() {
  const mode = resolveMode();
  const watches = readWatches();
  const results = [];

  console.log(`UzRailway Monitor check-tickets: mode=${mode}, watches=${watches.length}`);

  for (const watch of watches) {
    const res = mode === 'custom_api' ? await checkCustomApi(watch) : checkDemo(watch);
    results.push(res);
    console.log(`- ${res.depName} -> ${res.arvName} (${res.date}): ${res.status} (${res.message})`);
  }

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    mode,
    source: 'github_actions',
    note: mode === 'demo'
      ? 'Демо-режим (симуляция). Задайте Secret UZRAILWAY_API_URL для подключения официального партнёрского API.'
      : 'Снапшот обновлён через подключаемый API-адаптер в GitHub Actions.',
    results
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  console.log(`Сохранено: ${outputPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
