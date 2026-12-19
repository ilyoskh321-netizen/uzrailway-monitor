import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(rootDir, 'data'));
const stateFile = path.join(dataDir, 'state.json');

const PORT = Number(process.env.PORT) || 8765;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const DEFAULT_API_BODY = '{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}';

fs.mkdirSync(dataDir, { recursive: true });

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getEnvApiSettings() {
  const apiUrl = (process.env.UZRAILWAY_API_URL || '').trim();
  const explicitMode = (process.env.UZRAILWAY_MODE || '').trim().toLowerCase();
  const mode = explicitMode === 'custom_api' || explicitMode === 'api'
    ? 'custom_api'
    : explicitMode === 'demo'
      ? 'demo'
      : apiUrl
        ? 'custom_api'
        : 'demo';

  return {
    configured: Boolean(apiUrl),
    mode,
    apiUrl,
    apiMethod: ((process.env.UZRAILWAY_API_METHOD || 'POST').trim().toUpperCase() === 'GET') ? 'GET' : 'POST',
    apiAuthHeader: (process.env.UZRAILWAY_API_AUTH_HEADER || 'Authorization').trim(),
    apiAuthValue: (process.env.UZRAILWAY_API_AUTH_VALUE || '').trim(),
    apiExtraHeaders: process.env.UZRAILWAY_API_EXTRA_HEADERS || '',
    apiBodyTemplate: (process.env.UZRAILWAY_API_BODY_TEMPLATE || '').trim() || DEFAULT_API_BODY,
    apiTimeoutSec: Math.min(60, Math.max(3, Number(process.env.UZRAILWAY_API_TIMEOUT_SEC) || 15))
  };
}

function getDefaultState() {
  const envApi = getEnvApiSettings();
  return {
    settings: {
      mode: envApi.mode,
      autoCheckEnabled: true,
      defaultIntervalSec: 60,
      soundEnabled: true,
      soundStyle: 'chime',
      soundVolume: 0.7,
      browserNotify: true,
      apiUrl: '',
      apiMethod: envApi.apiMethod,
      apiAuthHeader: envApi.apiAuthHeader,
      apiAuthValue: '',
      apiExtraHeaders: '',
      apiBodyTemplate: DEFAULT_API_BODY,
      apiTimeoutSec: envApi.apiTimeoutSec
    },
    watches: [
      {
        id: 'watch-tash-sam',
        depCode: '2900000',
        depName: 'Ташкент (Центральный)',
        arvCode: '2900700',
        arvName: 'Самарканд',
        date: addDaysIso(3),
        carType: 'any',
        minSeats: 1,
        intervalSec: 60,
        enabled: true,
        lastCheck: null,
        lastStatus: 'idle',
        lastMessage: 'Ещё не проверялся',
        lastTrains: [],
        totalFound: 0
      },
      {
        id: 'watch-tash-nav',
        depCode: '2900000',
        depName: 'Ташкент (Центральный)',
        arvCode: '2900930',
        arvName: 'Навои',
        date: addDaysIso(4),
        carType: 'any',
        minSeats: 1,
        intervalSec: 60,
        enabled: true,
        lastCheck: null,
        lastStatus: 'idle',
        lastMessage: 'Ещё не проверялся',
        lastTrains: [],
        totalFound: 0
      },
      {
        id: 'watch-tash-buh',
        depCode: '2900000',
        depName: 'Ташкент (Центральный)',
        arvCode: '2900800',
        arvName: 'Бухара',
        date: addDaysIso(7),
        carType: 'Купе',
        minSeats: 2,
        intervalSec: 120,
        enabled: true,
        lastCheck: null,
        lastStatus: 'idle',
        lastMessage: 'Ещё не проверялся',
        lastTrains: [],
        totalFound: 0
      }
    ],
    history: []
  };
}

function loadState() {
  if (!fs.existsSync(stateFile)) {
    const initial = getDefaultState();
    saveState(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid state JSON');
    if (!Array.isArray(parsed.watches)) parsed.watches = [];
    if (!Array.isArray(parsed.history)) parsed.history = [];
    return parsed;
  } catch (err) {
    console.warn(`Не удалось прочитать ${stateFile}: ${err.message}. Создаю состояние по умолчанию.`);
    const fallback = getDefaultState();
    saveState(fallback);
    return fallback;
  }
}

function saveState(stateObj) {
  const safe = {
    settings: { ...(stateObj?.settings || {}) },
    watches: Array.isArray(stateObj?.watches) ? stateObj.watches : [],
    history: Array.isArray(stateObj?.history) ? stateObj.history.slice(0, 100) : []
  };
  fs.writeFileSync(stateFile, JSON.stringify(safe, null, 2) + '\n', 'utf8');
}

function getPublicStateView(stateObj) {
  const envApi = getEnvApiSettings();
  const safeSettings = { ...(stateObj.settings || {}) };
  // Никогда не отдаём серверный секрет на клиент
  safeSettings.serverApiConfigured = envApi.configured;
  if (envApi.configured && !safeSettings.apiUrl) {
    safeSettings.apiAuthValue = '';
  }
  return {
    settings: safeSettings,
    watches: stateObj.watches || [],
    history: stateObj.history || []
  };
}

function getMimeType(filePath) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.js':
    case '.mjs': return 'application/javascript; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.svg': return 'image/svg+xml';
    case '.png': return 'image/png';
    case '.ico': return 'image/x-icon';
    default: return 'application/octet-stream';
  }
}

function sendJson(res, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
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

  return candidates.filter(Boolean).map((t) => {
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

function runDemoCheck(forceSeats = false) {
  const roll = forceSeats ? 100 : randomInt(0, 99);
  const hasAfro = forceSeats || roll >= 62;
  const hasSharq = forceSeats || roll >= 48;
  const hasNight = forceSeats || roll >= 55;

  return {
    status: 'ok',
    httpCode: 200,
    source: 'demo',
    message: 'Демо-проверка выполнена на сервере (симуляция расписания UzRailway).',
    checkedAt: new Date().toISOString(),
    trains: [
      {
        number: '760Ф',
        brand: 'Afrosiyob',
        depTime: '07:28',
        arvTime: '09:41',
        duration: '2 ч 13 мин',
        cars: [
          { type: 'Эконом', freeSeats: hasAfro ? randomInt(1, 9) : 0, price: 250000 },
          { type: 'Бизнес', freeSeats: hasAfro && Math.random() > 0.45 ? randomInt(1, 4) : 0, price: 390000 },
          { type: 'VIP', freeSeats: forceSeats ? 2 : 0, price: 560000 }
        ]
      },
      {
        number: '012Ф',
        brand: 'Sharq',
        depTime: '09:00',
        arvTime: '12:20',
        duration: '3 ч 20 мин',
        cars: [
          { type: 'Сидячий', freeSeats: hasSharq ? randomInt(1, 14) : 0, price: 145000 },
          { type: 'Купе', freeSeats: hasSharq && (forceSeats || Math.random() > 0.6) ? randomInt(1, 5) : 0, price: 210000 }
        ]
      },
      {
        number: '058Ф',
        brand: 'Скорый',
        depTime: '21:10',
        arvTime: '01:05',
        duration: '3 ч 55 мин',
        cars: [
          { type: 'Плацкарт', freeSeats: hasNight ? randomInt(1, 12) : 0, price: 128000 },
          { type: 'Купе', freeSeats: hasNight && (forceSeats || Math.random() > 0.5) ? randomInt(1, 6) : 0, price: 195000 },
          { type: 'СВ', freeSeats: forceSeats ? 2 : 0, price: 365000 }
        ]
      }
    ]
  };
}

async function runCustomApiCheck(watch, incomingSettings) {
  const envApi = getEnvApiSettings();
  const useClientUrl = Boolean((incomingSettings?.apiUrl || '').trim());
  const apiUrl = useClientUrl ? incomingSettings.apiUrl.trim() : envApi.apiUrl;
  const methodRaw = useClientUrl ? incomingSettings?.apiMethod : envApi.apiMethod;
  const method = String(methodRaw || 'POST').trim().toUpperCase() === 'GET' ? 'GET' : 'POST';
  const authHeader = (useClientUrl ? incomingSettings?.apiAuthHeader : envApi.apiAuthHeader) || 'Authorization';
  const authValue = (useClientUrl ? incomingSettings?.apiAuthValue : envApi.apiAuthValue) || '';
  const extraHeaders = useClientUrl ? incomingSettings?.apiExtraHeaders : envApi.apiExtraHeaders;
  const bodyTemplate = (useClientUrl ? incomingSettings?.apiBodyTemplate : envApi.apiBodyTemplate) || DEFAULT_API_BODY;
  const timeoutSec = Math.min(60, Math.max(3, Number(useClientUrl ? incomingSettings?.apiTimeoutSec : envApi.apiTimeoutSec) || 15));

  const checkedAt = new Date().toISOString();

  if (!apiUrl || !/^https?:\/\//i.test(apiUrl)) {
    return {
      status: 'error',
      httpCode: 0,
      source: 'custom_api',
      checkedAt,
      message: 'Не указан URL официального/партнёрского API (ни в настройках сайта, ни в переменной окружения UZRAILWAY_API_URL на Railway).',
      trains: []
    };
  }

  const depCode = String(watch?.depCode || '');
  const arvCode = String(watch?.arvCode || '');
  const date = String(watch?.date || '');
  const depName = String(watch?.depName || depCode);
  const arvName = String(watch?.arvName || arvCode);

  const finalUrl = apiUrl
    .replaceAll('{{depCode}}', encodeURIComponent(depCode))
    .replaceAll('{{arvCode}}', encodeURIComponent(arvCode))
    .replaceAll('{{date}}', encodeURIComponent(date));

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'UzRailwayMonitor/1.0',
    ...parseExtraHeaders(extraHeaders)
  };
  if (authHeader.trim() && authValue.trim()) {
    headers[authHeader.trim()] = authValue.trim();
  }

  const fetchOpts = {
    method,
    headers,
    signal: AbortSignal.timeout(timeoutSec * 1000)
  };

  if (method === 'POST') {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json; charset=utf-8';
    fetchOpts.body = bodyTemplate
      .replaceAll('{{depCode}}', depCode)
      .replaceAll('{{arvCode}}', arvCode)
      .replaceAll('{{date}}', date)
      .replaceAll('{{depName}}', depName)
      .replaceAll('{{arvName}}', arvName);
  }

  let response;
  let text = '';
  try {
    response = await fetch(finalUrl, fetchOpts);
    text = await response.text();
  } catch (err) {
    return {
      status: 'error',
      httpCode: 0,
      source: 'custom_api',
      checkedAt,
      message: `Ошибка соединения с API: ${err.message}`,
      trains: []
    };
  }

  if (response.status === 403 || text.includes('RISK_FLOW_REQUIRED')) {
    return {
      status: 'blocked',
      httpCode: response.status,
      source: 'custom_api',
      checkedAt,
      message: `API вернул HTTP ${response.status} (антибот/ограничение доступа). Обход защиты отключён — используйте официальный B2B-ключ или откройте сайт вручную.`,
      trains: []
    };
  }

  if (!response.ok) {
    return {
      status: 'error',
      httpCode: response.status,
      source: 'custom_api',
      checkedAt,
      message: `API вернул ошибку HTTP ${response.status}.`,
      trains: []
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      status: 'error',
      httpCode: response.status,
      source: 'custom_api',
      checkedAt,
      message: `Ответ API не является корректным JSON (HTTP ${response.status}).`,
      trains: []
    };
  }

  if (parsed?.parameters?.riskCode) {
    return {
      status: 'blocked',
      httpCode: response.status,
      source: 'custom_api',
      checkedAt,
      message: `Сервер потребовал проверку доступа (${parsed.parameters.riskCode}). Обход защиты отключён.`,
      trains: []
    };
  }

  const trains = normalizeTrains(parsed);
  return {
    status: 'ok',
    httpCode: response.status,
    source: 'custom_api',
    checkedAt,
    message: `Получено поездов от API: ${trains.length}`,
    trains
  };
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);
  const method = (req.method || 'GET').toUpperCase();

  try {
    if (pathname === '/api/health' && method === 'GET') {
      const envApi = getEnvApiSettings();
      return sendJson(res, 200, {
        ok: true,
        service: 'uzrailway-monitor',
        runtime: 'node',
        mode: envApi.mode,
        serverApiConfigured: envApi.configured,
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/state' && method === 'GET') {
      const state = loadState();
      return sendJson(res, 200, getPublicStateView(state));
    }

    if (pathname === '/api/state' && method === 'PUT') {
      const body = await readJsonBody(req);
      saveState(body);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/check' && method === 'POST') {
      const payload = await readJsonBody(req);
      const state = loadState();
      const envApi = getEnvApiSettings();
      const mode = payload?.mode || state?.settings?.mode || envApi.mode || 'demo';
      const forceSeats = Boolean(payload?.forceSeats);
      const settings = payload?.settings || state?.settings || {};
      const watch = payload?.watch || {};

      const result = mode === 'custom_api'
        ? await runCustomApiCheck(watch, settings)
        : runDemoCheck(forceSeats);

      return sendJson(res, 200, result);
    }

    if (pathname === '/api/reset' && method === 'POST') {
      const fresh = getDefaultState();
      saveState(fresh);
      return sendJson(res, 200, getPublicStateView(fresh));
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API endpoint not found' });
    }

    // Static files from public/
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const fullPath = path.resolve(publicDir, rel);
    if (!fullPath.startsWith(publicDir + path.sep) && fullPath !== publicDir) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }

    const targetPath = fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()
      ? fullPath
      : path.join(publicDir, 'index.html');

    const data = fs.readFileSync(targetPath);
    res.writeHead(200, {
      'Content-Type': getMimeType(targetPath),
      'Content-Length': data.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`UzRailway Monitor backend запущен на http://${HOST}:${PORT}`);
  console.log(`DATA_DIR=${dataDir}`);
});
