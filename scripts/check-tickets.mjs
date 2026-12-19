import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'config', 'watches.json');
const stationsPath = path.join(rootDir, 'config', 'stations.json');
const outputPath = path.join(rootDir, 'public', 'results.json');

const DEFAULT_BODY_TEMPLATE = '{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}';

function readJsonArray(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Файл конфигурации не найден: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`${label} должен содержать JSON-массив.`);
  }
  return parsed;
}

function readWatches() {
  return readJsonArray(configPath, 'config/watches.json').filter((w) => w && w.enabled !== false);
}

function readStations() {
  if (!fs.existsSync(stationsPath)) return [];
  return readJsonArray(stationsPath, 'config/stations.json').filter((s) => s && s.code && s.name);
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

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function buildDemoTrains(depCode, arvCode) {
  const roll = randomInt(0, 99);
  const hasHighSpeed = ['2900000', '2900001', '2900002', '2900700', '2900800', '2900930', '2900750', '2900720'].includes(depCode)
    && ['2900000', '2900001', '2900002', '2900700', '2900800', '2900930', '2900750', '2900720'].includes(arvCode);
  const isFergana = ['2900680', '2900850', '2900865', '2900880'].includes(depCode)
    || ['2900680', '2900850', '2900865', '2900880'].includes(arvCode);

  const hasFast = roll >= 55;
  const hasDay = roll >= 40;
  const hasNight = roll >= 48;

  const trains = [];

  if (hasHighSpeed) {
    trains.push({
      number: '760Ф',
      brand: 'Afrosiyob',
      depTime: '07:28',
      arvTime: '09:41',
      duration: '2 ч 13 мин',
      cars: [
        { type: 'Эконом', freeSeats: hasFast ? randomInt(1, 9) : 0, price: 250000 },
        { type: 'Бизнес', freeSeats: hasFast && Math.random() > 0.45 ? randomInt(1, 4) : 0, price: 390000 },
        { type: 'VIP', freeSeats: roll >= 90 ? randomInt(1, 2) : 0, price: 560000 }
      ]
    });
  }

  trains.push({
    number: isFergana ? '062Ф' : '012Ф',
    brand: isFergana ? "O'zbekiston" : 'Sharq',
    depTime: isFergana ? '08:05' : '09:00',
    arvTime: isFergana ? '13:45' : '12:55',
    duration: isFergana ? '5 ч 40 мин' : '3 ч 55 мин',
    cars: [
      { type: 'Сидячий', freeSeats: hasDay ? randomInt(1, 14) : 0, price: 145000 },
      { type: 'Купе', freeSeats: hasDay && Math.random() > 0.55 ? randomInt(1, 6) : 0, price: 215000 }
    ]
  });

  trains.push({
    number: '058Ф',
    brand: 'Скорый',
    depTime: '21:10',
    arvTime: '03:20',
    duration: '6 ч 10 мин',
    cars: [
      { type: 'Плацкарт', freeSeats: hasNight ? randomInt(1, 12) : 0, price: 128000 },
      { type: 'Купе', freeSeats: hasNight && Math.random() > 0.5 ? randomInt(1, 6) : 0, price: 195000 },
      { type: 'СВ', freeSeats: roll >= 85 ? randomInt(1, 2) : 0, price: 365000 }
    ]
  });

  return trains;
}

function checkDemo(watch) {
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
    trains: buildDemoTrains(String(watch.depCode), String(watch.arvCode))
  };
}

function buildAllDemoWatches(explicitWatches, stations) {
  const defaultDate = addDaysIso(3);
  const byPair = new Map();
  const list = [];

  for (const w of explicitWatches) {
    const key = `${w.depCode}->${w.arvCode}`;
    byPair.set(key, w);
    list.push(w);
  }

  for (const dep of stations) {
    for (const arv of stations) {
      if (dep.code === arv.code) continue;
      const key = `${dep.code}->${arv.code}`;
      if (byPair.has(key)) continue;
      list.push({
        id: `auto-${dep.code}-${arv.code}`,
        depCode: dep.code,
        depName: dep.name,
        arvCode: arv.code,
        arvName: arv.name,
        date: defaultDate,
        carType: 'any',
        minSeats: 1,
        enabled: true
      });
    }
  }

  return list;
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
  const explicitWatches = readWatches();
  const stations = readStations();

  // В демо-режиме покрываем все пары между станциями из config/stations.json (17×16 = 272 маршрута),
  // а в custom_api опрашиваем только явно указанные в config/watches.json, чтобы не перегружать API.
  const watches = mode === 'demo' && stations.length > 0
    ? buildAllDemoWatches(explicitWatches, stations)
    : explicitWatches;

  const results = [];

  console.log(`UzRailway Monitor check-tickets: mode=${mode}, stations=${stations.length}, routes=${watches.length}`);

  for (const watch of watches) {
    const res = mode === 'custom_api' ? await checkCustomApi(watch) : checkDemo(watch);
    results.push(res);
    if (results.length <= 5 || mode === 'custom_api') {
      console.log(`- ${res.depName} -> ${res.arvName} (${res.date}): ${res.status}`);
    }
  }
  if (mode === 'demo' && results.length > 5) {
    console.log(`... и ещё ${results.length - 5} маршрутов сгенерировано (всего ${results.length}).`);
  }

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    mode,
    source: 'github_actions',
    stationCount: stations.length,
    routeCount: results.length,
    note: mode === 'demo'
      ? `Демо-режим: сгенерированы все ${results.length} маршрутов между ${stations.length} станциями UzRailway. Задайте Secret UZRAILWAY_API_URL для подключения официального партнёрского API.`
      : 'Снапшот обновлён через подключаемый API-адаптер в GitHub Actions (маршруты из config/watches.json).',
    results
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(snapshot) + '\n', 'utf8');
  console.log(`Сохранено: ${outputPath} (${Math.round(fs.statSync(outputPath).size / 1024)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
