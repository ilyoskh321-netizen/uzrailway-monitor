(() => {
  'use strict';

  const STORAGE_KEY = 'uzrailway_monitor_state_v1';
  const BANNER_KEY = 'uzrailway_monitor_banner_hidden';

  const STATIONS = [
    { code: '2900000', name: 'Ташкент (Центральный)' },
    { code: '2900001', name: 'Ташкент (Северный)' },
    { code: '2900002', name: 'Ташкент (Южный)' },
    { code: '2900700', name: 'Самарканд' },
    { code: '2900800', name: 'Бухара' },
    { code: '2900172', name: 'Хива' },
    { code: '2900790', name: 'Ургенч' },
    { code: '2900970', name: 'Нукус' },
    { code: '2900680', name: 'Андижан' },
    { code: '2900930', name: 'Навои' },
    { code: '2900720', name: 'Джизак' },
    { code: '2900750', name: 'Карши' },
    { code: '2900255', name: 'Термез' },
    { code: '2900850', name: 'Коканд' },
    { code: '2900865', name: 'Маргилан' },
    { code: '2900880', name: 'Наманган' },
    { code: '2900710', name: 'Гулистан' },
    { code: '__custom__', name: 'Другая станция (ввести код вручную)' }
  ];

  const DEFAULT_API_BODY = '{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}';

  let serverAvailable = false;
  let state = null;
  let lastSnapshot = null;
  let nextCheckMap = new Map();
  let inFlightSet = new Set();
  let audioCtx = null;

  // Helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function addDaysIso(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function formatDateRu(iso) {
    if (!iso) return '—';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function formatPrice(sum) {
    const n = Number(sum || 0);
    if (!n) return '';
    return `${n.toLocaleString('ru-RU')} сум`;
  }

  function formatCountdown(seconds) {
    if (seconds === null || seconds === undefined) return '—';
    const s = Math.max(0, Math.floor(seconds));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function makeDefaultState() {
    return {
      settings: {
        mode: 'demo',
        autoCheckEnabled: true,
        defaultIntervalSec: 60,
        soundEnabled: true,
        soundStyle: 'chime',
        soundVolume: 0.7,
        browserNotify: true,
        apiUrl: '',
        apiMethod: 'POST',
        apiAuthHeader: 'Authorization',
        apiAuthValue: '',
        apiExtraHeaders: '',
        apiBodyTemplate: DEFAULT_API_BODY,
        apiTimeoutSec: 15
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

  function ensureStateShape(raw) {
    const def = makeDefaultState();
    const s = raw && typeof raw === 'object' ? raw : def;
    s.settings = Object.assign({}, def.settings, s.settings || {});
    s.watches = Array.isArray(s.watches) ? s.watches : (s.watches ? [s.watches] : []);
    s.history = Array.isArray(s.history) ? s.history : (s.history ? [s.history] : []);
    s.watches = s.watches.filter(Boolean).map((w) => ({
      ...w,
      lastTrains: Array.isArray(w.lastTrains) ? w.lastTrains : (w.lastTrains ? [w.lastTrains] : []),
      enabled: w.enabled !== false,
      minSeats: Math.max(1, Number(w.minSeats) || 1),
      intervalSec: Math.max(15, Number(w.intervalSec) || 60),
      totalFound: Number(w.totalFound) || 0
    }));
    return s;
  }

  function showToast(text, kind = 'info') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${kind === 'success' ? 'toast-success' : kind === 'error' ? 'toast-error' : ''}`;
    el.textContent = text;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 4200);
  }

  // Sound & Browser Notifications
  function ensureAudioContext() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(ctx, freq, startOffset, duration, volume, type = 'sine') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), ctx.currentTime + startOffset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startOffset);
    osc.stop(ctx.currentTime + startOffset + duration + 0.02);
  }

  function playAlertSound(force = false) {
    if (!force && !state.settings.soundEnabled) return;
    const vol = Number(state.settings.soundVolume ?? 0.7);
    if (vol <= 0) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const style = state.settings.soundStyle || 'chime';
    const peak = Math.min(0.45, vol * 0.45);
    if (style === 'double') {
      playTone(ctx, 784, 0, 0.16, peak, 'triangle');
      playTone(ctx, 1046.5, 0.2, 0.24, peak, 'triangle');
    } else if (style === 'soft') {
      playTone(ctx, 659.25, 0, 0.35, peak * 0.85, 'sine');
    } else {
      // Вокзальный перезвон (C5 -> E5 -> G5 -> C6)
      playTone(ctx, 523.25, 0.0, 0.22, peak, 'triangle');
      playTone(ctx, 659.25, 0.16, 0.22, peak, 'triangle');
      playTone(ctx, 783.99, 0.32, 0.26, peak, 'triangle');
      playTone(ctx, 1046.5, 0.50, 0.48, peak * 0.9, 'sine');
    }
  }

  function updateNotifyPermissionUI() {
    const label = $('notifyPermissionStatus');
    const btn = $('requestNotifyBtn');
    if (!('Notification' in window)) {
      label.textContent = 'Браузер не поддерживает Notification API.';
      btn.disabled = true;
      return;
    }
    const perm = Notification.permission;
    if (perm === 'granted') {
      label.textContent = 'Статус разрешения: разрешено.';
      btn.textContent = 'Разрешено';
      btn.disabled = true;
    } else if (perm === 'denied') {
      label.textContent = 'Статус разрешения: заблокировано в настройках браузера.';
      btn.textContent = 'Заблокировано';
      btn.disabled = true;
    } else {
      label.textContent = 'Статус разрешения: ещё не запрошено.';
      btn.textContent = 'Разрешить';
      btn.disabled = false;
    }
  }

  function sendBrowserNotification(title, body, force = false) {
    if (!force && !state.settings.browserNotify) return;
    if (!('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, {
        body,
        tag: 'uzrailway-ticket-found'
      });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      // Игнорируем ограничения браузера
    }
  }

  // Persistence
  async function loadInitialState() {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        serverAvailable = true;
      }
    } catch {
      serverAvailable = false;
    }

    updateServerBadge();

    if (serverAvailable) {
      try {
        const res = await fetch('/api/state', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          state = ensureStateShape(data);
          return;
        }
      } catch {
        // Fallback below
      }
    }

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        state = ensureStateShape(JSON.parse(raw));
        return;
      }
    } catch {
      // Fallback below
    }

    state = makeDefaultState();
  }

  let saveTimer = null;
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota issues
    }
    if (!serverAvailable) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state)
        });
      } catch {
        serverAvailable = false;
        updateServerBadge();
      }
    }, 150);
  }

  // Demo fallback when opened directly without server.ps1
  function runLocalDemoCheck(forceSeats = false) {
    const roll = forceSeats ? 100 : Math.floor(Math.random() * 100);
    const hasAfro = forceSeats || roll >= 62;
    const hasSharq = forceSeats || roll >= 48;
    const hasNight = forceSeats || roll >= 55;
    const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

    return {
      status: 'ok',
      httpCode: 200,
      source: 'demo',
      checkedAt: new Date().toISOString(),
      message: 'Демо-проверка выполнена (локальная симуляция).',
      trains: [
        {
          number: '760Ф',
          brand: 'Afrosiyob',
          depTime: '07:28',
          arvTime: '09:41',
          duration: '2 ч 13 мин',
          cars: [
            { type: 'Эконом', freeSeats: hasAfro ? rand(1, 9) : 0, price: 250000 },
            { type: 'Бизнес', freeSeats: hasAfro && Math.random() > 0.45 ? rand(1, 4) : 0, price: 390000 },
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
            { type: 'Сидячий', freeSeats: hasSharq ? rand(1, 14) : 0, price: 145000 },
            { type: 'Купе', freeSeats: hasSharq && (forceSeats || Math.random() > 0.6) ? rand(1, 5) : 0, price: 210000 }
          ]
        },
        {
          number: '058Ф',
          brand: 'Скорый',
          depTime: '21:10',
          arvTime: '01:05',
          duration: '3 ч 55 мин',
          cars: [
            { type: 'Плацкарт', freeSeats: hasNight ? rand(1, 12) : 0, price: 128000 },
            { type: 'Купе', freeSeats: hasNight && (forceSeats || Math.random() > 0.5) ? rand(1, 6) : 0, price: 195000 },
            { type: 'СВ', freeSeats: forceSeats ? 2 : 0, price: 365000 }
          ]
        }
      ]
    };
  }

  function evaluateMatches(watch, trains) {
    const wantedType = (watch.carType || 'any').toLowerCase();
    const minSeats = Math.max(1, Number(watch.minSeats) || 1);
    let totalSeats = 0;
    const matchedDetails = [];

    for (const train of trains || []) {
      const cars = Array.isArray(train.cars) ? train.cars : (train.cars ? [train.cars] : []);
      let trainSeats = 0;
      for (const car of cars) {
        const cType = String(car.type || '').toLowerCase();
        const free = Number(car.freeSeats || 0);
        const typeMatch = wantedType === 'any' || cType.includes(wantedType);
        if (typeMatch && free > 0) {
          trainSeats += free;
          totalSeats += free;
          matchedDetails.push(`${train.number} ${car.type}: ${free}`);
        }
      }
      train._match = trainSeats >= minSeats;
    }

    const found = totalSeats >= minSeats;
    return { found, totalSeats, matchedDetails };
  }

  function pushHistory(entry) {
    state.history.unshift(entry);
    if (state.history.length > 100) {
      state.history = state.history.slice(0, 100);
    }
  }

  async function fetchSnapshotJson() {
    try {
      const res = await fetch(`./results.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || typeof data !== 'object' || !Array.isArray(data.results)) return null;
      lastSnapshot = data;
      updateSnapshotUI();
      return data;
    } catch {
      return null;
    }
  }

  function updateSnapshotUI() {
    const box = $('githubSnapshotInfo');
    const txt = $('githubSnapshotText');
    if (!box || !txt) return;
    if (!lastSnapshot) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    if (lastSnapshot.generatedAt) {
      const dt = new Date(lastSnapshot.generatedAt).toLocaleString('ru-RU');
      const count = Array.isArray(lastSnapshot.results) ? lastSnapshot.results.length : 0;
      txt.textContent = `Обновлён: ${dt} · маршрутов: ${count} · режим: ${lastSnapshot.mode || 'demo'}. ${lastSnapshot.note || ''}`;
    } else {
      txt.textContent = lastSnapshot.note || 'Снапшот ещё не обновлялся через GitHub Actions.';
    }
  }

  function matchWatchInSnapshot(watch, snapshot) {
    const list = Array.isArray(snapshot?.results) ? snapshot.results : [];
    return list.find((r) => r.id && r.id === watch.id)
      || list.find((r) => String(r.depCode) === String(watch.depCode) && String(r.arvCode) === String(watch.arvCode) && String(r.date) === String(watch.date))
      || list.find((r) => String(r.depCode) === String(watch.depCode) && String(r.arvCode) === String(watch.arvCode))
      || null;
  }

  function importWatchesFromSnapshot() {
    if (!lastSnapshot || !Array.isArray(lastSnapshot.results) || !lastSnapshot.results.length) {
      showToast('В results.json пока нет маршрутов для импорта.', 'info');
      return;
    }
    const explicitOnly = lastSnapshot.results.filter((r) => !String(r.id || '').startsWith('auto-'));
    const sourceList = explicitOnly.length ? explicitOnly : lastSnapshot.results.slice(0, 5);
    let added = 0;
    for (const r of sourceList) {
      const exists = state.watches.some((w) => w.id === r.id || (w.depCode === r.depCode && w.arvCode === r.arvCode && w.date === r.date));
      if (exists) continue;
      state.watches.push({
        id: r.id || `watch-gh-${Date.now()}-${added}`,
        depCode: String(r.depCode),
        depName: String(r.depName || r.depCode),
        arvCode: String(r.arvCode),
        arvName: String(r.arvName || r.arvCode),
        date: String(r.date || addDaysIso(3)),
        carType: String(r.carType || 'any'),
        minSeats: Math.max(1, Number(r.minSeats) || 1),
        intervalSec: 300,
        enabled: true,
        lastCheck: null,
        lastStatus: 'idle',
        lastMessage: 'Импортирован из results.json',
        lastTrains: [],
        totalFound: 0
      });
      added++;
    }
    if (added > 0) {
      saveState();
      renderAll();
      showToast(`Импортировано основных маршрутов: ${added}`, 'success');
    } else {
      showToast('Основные маршруты из config/watches.json уже добавлены. Остальные 272 пары доступны при добавлении вручную.', 'info');
    }
  }

  async function checkWatch(watch, options = {}) {
    const { forceSeats = false, manual = false } = options;
    if (!watch || inFlightSet.has(watch.id)) return;

    inFlightSet.add(watch.id);
    const prevFound = Number(watch.totalFound || 0);
    watch.lastStatus = 'checking';
    renderWatches();

    let result;
    const mode = state.settings.mode || 'demo';

    try {
      if (mode === 'github_results') {
        const snap = await fetchSnapshotJson();
        if (!snap) {
          result = {
            status: 'error',
            source: 'github_actions',
            checkedAt: new Date().toISOString(),
            message: 'Не удалось загрузить ./results.json.',
            trains: []
          };
        } else if (!snap.generatedAt) {
          result = {
            status: 'error',
            source: 'github_actions',
            checkedAt: new Date().toISOString(),
            message: snap.note || 'Снапшот results.json ещё не заполнен. Запустите workflow в GitHub Actions.',
            trains: []
          };
        } else {
          const item = matchWatchInSnapshot(watch, snap);
          if (!item && (snap.mode || 'demo') === 'demo') {
            // Для нестандартных кодов станций в демо-режиме показываем локальную симуляцию вместо ошибки
            result = runLocalDemoCheck(forceSeats);
            result.source = 'github_actions';
            result.message = 'Демо-проверка (пользовательский код станции, не из config/stations.json).';
          } else if (!item) {
            result = {
              status: 'error',
              source: 'github_actions',
              checkedAt: snap.generatedAt,
              message: 'Маршрут не найден в config/watches.json (results.json). Добавьте его в config/watches.json для опроса реального API.',
              trains: []
            };
          } else {
            const dateNote = item.date && watch.date && item.date !== watch.date
              ? ` (базовый снапшот на ${formatDateRu(item.date)})`
              : '';
            result = {
              status: item.status || 'ok',
              source: item.source === 'custom_api' ? 'custom_api' : 'github_actions',
              checkedAt: item.checkedAt || snap.generatedAt,
              message: (item.message || 'Данные загружены из results.json') + dateNote,
              trains: Array.isArray(item.trains) ? item.trains : []
            };
          }
        }
      } else if (serverAvailable) {
        const res = await fetch('/api/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            forceSeats,
            watch,
            settings: state.settings
          })
        });
        result = await res.json();
      } else if (mode === 'custom_api') {
        result = {
          status: 'error',
          source: 'custom_api',
          checkedAt: new Date().toISOString(),
          message: 'Для запросов к внешнему API запустите локальный сервер через start.bat или переключитесь на режим GitHub Actions (results.json).',
          trains: []
        };
      } else {
        result = runLocalDemoCheck(forceSeats);
      }
    } catch (err) {
      result = {
        status: 'error',
        source: mode,
        checkedAt: new Date().toISOString(),
        message: `Ошибка запроса: ${err.message}`,
        trains: []
      };
    } finally {
      inFlightSet.delete(watch.id);
    }

    watch.lastCheck = result.checkedAt || new Date().toISOString();
    nextCheckMap.set(watch.id, Date.now() + (watch.intervalSec * 1000));

    if (result.status === 'ok') {
      const trains = Array.isArray(result.trains) ? result.trains : (result.trains ? [result.trains] : []);
      const evalRes = evaluateMatches(watch, trains);
      watch.lastTrains = trains;
      watch.totalFound = evalRes.totalSeats;
      const sourceLabel = result.source === 'custom_api' ? 'API' : result.source === 'github_actions' ? 'GitHub' : 'Демо';

      if (evalRes.found) {
        watch.lastStatus = 'found';
        watch.lastMessage = `Найдены места (${evalRes.totalSeats}): ${evalRes.matchedDetails.slice(0, 4).join(', ')}`;
        pushHistory({
          time: watch.lastCheck,
          route: `${watch.depName} → ${watch.arvName}`,
          date: watch.date,
          source: sourceLabel,
          status: 'found',
          details: watch.lastMessage
        });

        const shouldAlert = forceSeats || prevFound === 0 || evalRes.totalSeats > prevFound;
        if (shouldAlert) {
          const title = `Есть билеты: ${watch.depName} → ${watch.arvName}`;
          const body = `${formatDateRu(watch.date)} · Свободных мест: ${evalRes.totalSeats}. ${evalRes.matchedDetails.slice(0, 3).join(', ')}`;
          playAlertSound(false);
          sendBrowserNotification(title, body, false);
          showToast(`${title} (${evalRes.totalSeats} мест)`, 'success');
        }
      } else {
        watch.lastStatus = 'none';
        watch.lastMessage = `Подходящих мест пока нет (поездов в ответе: ${trains.length}).`;
        pushHistory({
          time: watch.lastCheck,
          route: `${watch.depName} → ${watch.arvName}`,
          date: watch.date,
          source: sourceLabel,
          status: 'none',
          details: watch.lastMessage
        });
        if (manual) {
          showToast(`${watch.depName} → ${watch.arvName}: мест нет`, 'info');
        }
      }
    } else if (result.status === 'blocked') {
      watch.lastStatus = 'blocked';
      watch.lastMessage = result.message || 'Запрос заблокирован защитой API.';
      pushHistory({
        time: watch.lastCheck,
        route: `${watch.depName} → ${watch.arvName}`,
        date: watch.date,
        source: 'API',
        status: 'blocked',
        details: watch.lastMessage
      });
      showToast(watch.lastMessage, 'error');
    } else {
      watch.lastStatus = 'error';
      watch.lastMessage = result.message || 'Ошибка при проверке.';
      const errSource = result.source === 'custom_api' ? 'API' : result.source === 'github_actions' ? 'GitHub' : 'Демо';
      pushHistory({
        time: watch.lastCheck,
        route: `${watch.depName} → ${watch.arvName}`,
        date: watch.date,
        source: errSource,
        status: 'error',
        details: watch.lastMessage
      });
      if (manual) showToast(watch.lastMessage, 'error');
    }

    saveState();
    renderAll();
  }

  async function checkAllWatches() {
    const targets = state.watches.filter((w) => w.enabled);
    if (!targets.length) {
      showToast('Нет активных маршрутов для проверки.', 'info');
      return;
    }
    const btn = $('checkAllBtn');
    btn.disabled = true;
    try {
      for (const w of targets) {
        await checkWatch(w, { manual: true });
      }
    } finally {
      btn.disabled = false;
    }
  }

  // Rendering
  function updateServerBadge() {
    const badge = $('serverBadge');
    if (serverAvailable) {
      badge.textContent = 'Сервер подключён';
      badge.className = 'status-pill pill-online';
    } else {
      badge.textContent = 'Без сервера (браузер)';
      badge.className = 'status-pill pill-neutral';
    }
  }

  function renderHeaderAndStats() {
    const mode = state.settings.mode || 'demo';
    const modeBadge = $('modeBadge');
    if (mode === 'demo') {
      modeBadge.textContent = 'Демо-режим';
      modeBadge.className = 'status-pill pill-demo';
    } else if (mode === 'github_results') {
      modeBadge.textContent = 'GitHub Actions';
      modeBadge.className = 'status-pill pill-api';
    } else {
      modeBadge.textContent = 'Свой API';
      modeBadge.className = 'status-pill pill-api';
    }

    const autoOn = !!state.settings.autoCheckEnabled;
    $('toggleAutoLabel').textContent = autoOn ? 'Автопроверка: вкл' : 'Автопроверка: пауза';
    $('toggleAutoDot').className = autoOn ? 'live-dot' : 'live-dot paused';

    const activeWatches = state.watches.filter((w) => w.enabled);
    const foundWatches = state.watches.filter((w) => w.lastStatus === 'found');
    const totalSeats = foundWatches.reduce((acc, w) => acc + Number(w.totalFound || 0), 0);

    $('statActive').textContent = String(activeWatches.length);
    $('statTotal').textContent = `Всего: ${state.watches.length}`;
    $('statAvailable').textContent = String(foundWatches.length);
    $('statSeatsTotal').textContent = `Свободных мест: ${totalSeats}`;
    $('statChecks').textContent = String(state.history.length);
    $('statLastCheck').textContent = state.history.length ? `Последняя: ${formatTime(state.history[0].time)}` : 'Ещё не запускались';
    $('historyCount').textContent = String(state.history.length);

    updateCountdownUI();
  }

  function updateCountdownUI() {
    if (!state.settings.autoCheckEnabled) {
      $('statCountdown').textContent = 'Пауза';
      $('statCountdownHint').textContent = 'Нажмите «Автопроверка» для старта';
      return;
    }
    const active = state.watches.filter((w) => w.enabled);
    if (!active.length) {
      $('statCountdown').textContent = '—';
      $('statCountdownHint').textContent = 'Нет активных маршрутов';
      return;
    }
    const now = Date.now();
    let nearest = Infinity;
    for (const w of active) {
      const target = nextCheckMap.get(w.id);
      if (typeof target === 'number') {
        nearest = Math.min(nearest, (target - now) / 1000);
      }
    }
    if (!Number.isFinite(nearest)) {
      $('statCountdown').textContent = '0:00';
      $('statCountdownHint').textContent = 'Подготовка проверки...';
    } else {
      $('statCountdown').textContent = formatCountdown(nearest);
      $('statCountdownHint').textContent = 'Автопроверка активна';
    }
  }

  function getStatusMeta(status) {
    switch (status) {
      case 'found': return { text: 'Есть места', cls: 'badge-found' };
      case 'none': return { text: 'Нет мест', cls: 'badge-none' };
      case 'checking': return { text: 'Проверка...', cls: 'badge-checking' };
      case 'blocked': return { text: 'Блокировка API', cls: 'badge-blocked' };
      case 'error': return { text: 'Ошибка', cls: 'badge-error' };
      default: return { text: 'Ожидает', cls: 'badge-idle' };
    }
  }

  function renderWatches() {
    const list = $('watchesList');
    const empty = $('watchesEmpty');

    if (!state.watches.length) {
      list.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    const isDemo = (state.settings.mode || 'demo') === 'demo';
    const now = Date.now();

    list.innerHTML = state.watches.map((w) => {
      const st = getStatusMeta(w.lastStatus);
      const target = nextCheckMap.get(w.id);
      const remSec = w.enabled && state.settings.autoCheckEnabled && target
        ? formatCountdown((target - now) / 1000)
        : '—';
      const carLabel = w.carType === 'any' ? 'Любой вагон' : w.carType;
      const trains = Array.isArray(w.lastTrains) ? w.lastTrains : [];

      const trainsHtml = trains.length
        ? `<div class="trains-grid">${trains.map((t) => {
            const cars = Array.isArray(t.cars) ? t.cars : [];
            const chips = cars.map((c) => {
              const free = Number(c.freeSeats || 0);
              const priceText = c.price ? ` · ${formatPrice(c.price)}` : '';
              return `<span class="car-chip ${free > 0 ? 'available' : ''}">${escapeHtml(c.type)}: ${free}${escapeHtml(priceText)}</span>`;
            }).join('');
            return `
              <div class="train-item ${t._match ? 'train-match' : ''}">
                <div class="train-head">
                  <span class="train-title">№ ${escapeHtml(t.number)} · ${escapeHtml(t.brand)}</span>
                  <span class="train-time">${escapeHtml(t.depTime)} → ${escapeHtml(t.arvTime)}</span>
                </div>
                <div class="muted">${t.duration ? `В пути: ${escapeHtml(t.duration)}` : ''}</div>
                <div class="car-chips">${chips || '<span class="muted">Нет данных по вагонам</span>'}</div>
              </div>
            `;
          }).join('')}</div>`
        : '';

      return `
        <article class="watch-card ${w.lastStatus === 'found' ? 'has-seats' : ''} ${w.enabled ? '' : 'is-paused'}" data-id="${escapeHtml(w.id)}">
          <div class="watch-top">
            <div>
              <div class="watch-route">
                <span>${escapeHtml(w.depName)}</span>
                <span class="route-arrow">→</span>
                <span>${escapeHtml(w.arvName)}</span>
              </div>
              <div class="watch-meta">
                <span>Дата: <b>${escapeHtml(formatDateRu(w.date))}</b></span>
                <span>Вагон: <b>${escapeHtml(carLabel)}</b></span>
                <span>Мин. мест: <b>${escapeHtml(w.minSeats)}</b></span>
                <span>Интервал: <b>${escapeHtml(w.intervalSec)} с</b></span>
                <span>Коды: <code>${escapeHtml(w.depCode)}</code> → <code>${escapeHtml(w.arvCode)}</code></span>
              </div>
            </div>
            <span class="watch-status-badge ${st.cls}">${st.text}</span>
          </div>

          <div class="watch-message ${w.lastStatus === 'error' || w.lastStatus === 'blocked' ? 'msg-error' : ''}">
            <span>${escapeHtml(w.lastMessage || 'Ожидает первой проверки')}</span>
            <span class="muted">
              ${w.lastCheck ? `Проверено: ${formatTime(w.lastCheck)}` : 'Ещё не проверялось'}
              · След.: <b data-countdown="${escapeHtml(w.id)}">${remSec}</b>
            </span>
          </div>

          ${trainsHtml}

          <div class="watch-actions">
            <div class="watch-actions-left">
              <button class="btn btn-primary btn-sm" data-action="check" type="button" ${inFlightSet.has(w.id) ? 'disabled' : ''}>Проверить сейчас</button>
              ${isDemo ? `<button class="btn btn-secondary btn-sm" data-action="simulate" type="button" ${inFlightSet.has(w.id) ? 'disabled' : ''}>Симулировать места</button>` : ''}
              <button class="btn btn-secondary btn-sm" data-action="toggle" type="button">${w.enabled ? 'Пауза' : 'Возобновить'}</button>
            </div>
            <div class="watch-actions-right">
              <a class="btn btn-ghost btn-sm" href="https://eticket.uzrailpass.uz/ru/home" target="_blank" rel="noopener noreferrer">На UzRailPass ↗</a>
              <button class="btn btn-ghost btn-sm" data-action="copy" type="button">Копировать</button>
              <button class="btn btn-danger-outline btn-sm" data-action="delete" type="button">Удалить</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function renderSettingsForms() {
    const mode = state.settings.mode || 'demo';
    document.querySelectorAll('input[name="sourceMode"]').forEach((r) => {
      r.checked = r.value === mode;
    });
    $('modeCardDemo').classList.toggle('selected', mode === 'demo');
    $('modeCardGithub').classList.toggle('selected', mode === 'github_results');
    $('modeCardCustom').classList.toggle('selected', mode === 'custom_api');
    updateSnapshotUI();

    $('apiUrlInput').value = state.settings.apiUrl || '';
    $('apiMethodSelect').value = state.settings.apiMethod || 'POST';
    $('apiTimeoutInput').value = state.settings.apiTimeoutSec || 15;
    $('apiAuthHeaderInput').value = state.settings.apiAuthHeader || 'Authorization';
    $('apiAuthValueInput').value = state.settings.apiAuthValue || '';
    $('apiExtraHeadersInput').value = state.settings.apiExtraHeaders || '';
    $('apiBodyTemplateInput').value = state.settings.apiBodyTemplate || DEFAULT_API_BODY;

    $('browserNotifyToggle').checked = !!state.settings.browserNotify;
    $('soundEnabledToggle').checked = !!state.settings.soundEnabled;
    $('soundStyleSelect').value = state.settings.soundStyle || 'chime';
    const vol = Number(state.settings.soundVolume ?? 0.7);
    $('soundVolumeRange').value = String(vol);
    $('volumeLabel').textContent = `${Math.round(vol * 100)}%`;
  }

  function renderHistory() {
    const filter = $('historyFilterSelect').value || 'all';
    const rows = state.history.filter((h) => filter === 'all' || h.status === filter);
    const body = $('historyBody');
    const empty = $('historyEmpty');

    if (!rows.length) {
      body.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    body.innerHTML = rows.map((h) => {
      const st = getStatusMeta(h.status);
      return `
        <tr>
          <td class="stat-mono">${escapeHtml(formatTime(h.time))}</td>
          <td><b>${escapeHtml(h.route)}</b></td>
          <td>${escapeHtml(formatDateRu(h.date))}</td>
          <td>${escapeHtml(h.source)}</td>
          <td><span class="watch-status-badge ${st.cls}">${st.text}</span></td>
          <td>${escapeHtml(h.details)}</td>
        </tr>
      `;
    }).join('');
  }

  function renderAll() {
    renderHeaderAndStats();
    renderWatches();
    renderHistory();
  }

  function populateStations() {
    const optionsHtml = STATIONS.map((s) => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.name)}</option>`).join('');
    $('depSelect').innerHTML = optionsHtml;
    $('arvSelect').innerHTML = optionsHtml;
    $('depSelect').value = '2900000';
    $('arvSelect').value = '2900700';
    $('dateInput').value = addDaysIso(3);
    $('dateInput').min = addDaysIso(0);
  }

  function syncCustomCodeInput(selectId, inputId) {
    const isCustom = $(selectId).value === '__custom__';
    $(inputId).classList.toggle('hidden', !isCustom);
    $(inputId).required = isCustom;
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
        });
        document.querySelectorAll('.tab-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `tab-${target}`);
        });
      });
    });

    // Banner dismiss
    if (localStorage.getItem(BANNER_KEY) === '1') {
      $('infoBanner').classList.add('hidden');
    }
    $('dismissBannerBtn').addEventListener('click', () => {
      $('infoBanner').classList.add('hidden');
      localStorage.setItem(BANNER_KEY, '1');
    });

    // Topbar actions
    $('toggleAutoBtn').addEventListener('click', () => {
      state.settings.autoCheckEnabled = !state.settings.autoCheckEnabled;
      saveState();
      renderHeaderAndStats();
      showToast(state.settings.autoCheckEnabled ? 'Автопроверка запущена' : 'Автопроверка на паузе', 'info');
    });

    $('checkAllBtn').addEventListener('click', checkAllWatches);

    // Stations form
    $('depSelect').addEventListener('change', () => syncCustomCodeInput('depSelect', 'depCustomCode'));
    $('arvSelect').addEventListener('change', () => syncCustomCodeInput('arvSelect', 'arvCustomCode'));

    $('swapStationsBtn').addEventListener('click', () => {
      const depVal = $('depSelect').value;
      const arvVal = $('arvSelect').value;
      const depCustom = $('depCustomCode').value;
      const arvCustom = $('arvCustomCode').value;
      $('depSelect').value = arvVal;
      $('arvSelect').value = depVal;
      $('depCustomCode').value = arvCustom;
      $('arvCustomCode').value = depCustom;
      syncCustomCodeInput('depSelect', 'depCustomCode');
      syncCustomCodeInput('arvSelect', 'arvCustomCode');
    });

    $('addWatchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const depSel = $('depSelect').value;
      const arvSel = $('arvSelect').value;
      const depCode = depSel === '__custom__' ? $('depCustomCode').value.trim() : depSel;
      const arvCode = arvSel === '__custom__' ? $('arvCustomCode').value.trim() : arvSel;

      if (!depCode || !arvCode) {
        showToast('Укажите коды станций отправления и назначения.', 'error');
        return;
      }
      if (depCode === arvCode) {
        showToast('Станция отправления и назначения не должны совпадать.', 'error');
        return;
      }

      const depName = depSel === '__custom__' ? `Станция ${depCode}` : (STATIONS.find((s) => s.code === depSel)?.name || depCode);
      const arvName = arvSel === '__custom__' ? `Станция ${arvCode}` : (STATIONS.find((s) => s.code === arvSel)?.name || arvCode);

      const newWatch = {
        id: `watch-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        depCode,
        depName,
        arvCode,
        arvName,
        date: $('dateInput').value,
        carType: $('carTypeSelect').value,
        minSeats: Math.max(1, Number($('minSeatsInput').value) || 1),
        intervalSec: Math.max(15, Number($('intervalInput').value) || 60),
        enabled: true,
        lastCheck: null,
        lastStatus: 'idle',
        lastMessage: 'Добавлен, запускаю первую проверку...',
        lastTrains: [],
        totalFound: 0
      };

      state.watches.unshift(newWatch);
      nextCheckMap.set(newWatch.id, Date.now() + newWatch.intervalSec * 1000);
      saveState();
      renderAll();
      showToast(`Маршрут ${depName} → ${arvName} добавлен`, 'success');
      checkWatch(newWatch, { manual: true });
    });

    // Watch list actions (delegated)
    $('watchesList').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const card = btn.closest('.watch-card');
      const id = card?.dataset.id;
      const watch = state.watches.find((w) => w.id === id);
      if (!watch) return;

      const action = btn.dataset.action;
      if (action === 'check') {
        checkWatch(watch, { manual: true });
      } else if (action === 'simulate') {
        checkWatch(watch, { forceSeats: true, manual: true });
      } else if (action === 'toggle') {
        watch.enabled = !watch.enabled;
        if (watch.enabled) {
          nextCheckMap.set(watch.id, Date.now() + watch.intervalSec * 1000);
        }
        saveState();
        renderAll();
      } else if (action === 'copy') {
        const text = `${watch.depName} (${watch.depCode}) → ${watch.arvName} (${watch.arvCode}), дата: ${formatDateRu(watch.date)}, вагон: ${watch.carType === 'any' ? 'любой' : watch.carType}`;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(text).then(() => showToast('Маршрут скопирован в буфер обмена', 'info')).catch(() => showToast(text, 'info'));
        } else {
          showToast(text, 'info');
        }
      } else if (action === 'delete') {
        state.watches = state.watches.filter((w) => w.id !== id);
        nextCheckMap.delete(id);
        saveState();
        renderAll();
        showToast('Маршрут удалён', 'info');
      }
    });

    // API Mode & Settings
    document.querySelectorAll('input[name="sourceMode"]').forEach((r) => {
      r.addEventListener('change', () => {
        state.settings.mode = r.value;
        saveState();
        renderSettingsForms();
        renderAll();
        const msg = r.value === 'demo'
          ? 'Включён демо-режим'
          : r.value === 'github_results'
            ? 'Включён режим GitHub Actions (results.json)'
            : 'Включён режим подключаемого API';
        showToast(msg, 'info');
      });
    });

    $('refreshSnapshotBtn').addEventListener('click', async () => {
      const snap = await fetchSnapshotJson();
      if (!snap) {
        showToast('Не удалось загрузить ./results.json', 'error');
        return;
      }
      if (!snap.generatedAt) {
        showToast('Файл results.json найден, но ещё не обновлялся через GitHub Actions.', 'info');
        return;
      }
      showToast('Снапшот results.json обновлён', 'success');
      if (state.settings.mode === 'github_results') {
        checkAllWatches();
      }
    });

    $('importSnapshotWatchesBtn').addEventListener('click', importWatchesFromSnapshot);

    function readApiFormIntoState() {
      state.settings.apiUrl = $('apiUrlInput').value.trim();
      state.settings.apiMethod = $('apiMethodSelect').value;
      state.settings.apiTimeoutSec = Math.max(3, Math.min(60, Number($('apiTimeoutInput').value) || 15));
      state.settings.apiAuthHeader = $('apiAuthHeaderInput').value.trim();
      state.settings.apiAuthValue = $('apiAuthValueInput').value.trim();
      state.settings.apiExtraHeaders = $('apiExtraHeadersInput').value;
      state.settings.apiBodyTemplate = $('apiBodyTemplateInput').value.trim() || DEFAULT_API_BODY;
    }

    $('saveApiSettingsBtn').addEventListener('click', () => {
      readApiFormIntoState();
      saveState();
      const out = $('apiTestResult');
      out.textContent = 'Настройки сохранены.';
      out.className = 'inline-result ok';
      showToast('Настройки API сохранены', 'success');
    });

    $('testApiBtn').addEventListener('click', async () => {
      readApiFormIntoState();
      saveState();
      const out = $('apiTestResult');
      out.textContent = 'Проверка соединения...';
      out.className = 'inline-result';

      if (!serverAvailable) {
        out.textContent = 'Локальный сервер не запущен. Откройте сайт через start.bat.';
        out.className = 'inline-result err';
        return;
      }

      const sampleWatch = state.watches[0] || {
        depCode: '2900000',
        depName: 'Ташкент (Центральный)',
        arvCode: '2900700',
        arvName: 'Самарканд',
        date: addDaysIso(3)
      };

      try {
        const res = await fetch('/api/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'custom_api', watch: sampleWatch, settings: state.settings })
        });
        const data = await res.json();
        if (data.status === 'ok') {
          out.textContent = `Успешно: ${data.message}`;
          out.className = 'inline-result ok';
        } else {
          out.textContent = data.message || 'Ошибка проверки API.';
          out.className = 'inline-result err';
        }
      } catch (err) {
        out.textContent = `Ошибка: ${err.message}`;
        out.className = 'inline-result err';
      }
    });

    // Alerts & Sound
    $('requestNotifyBtn').addEventListener('click', async () => {
      if (!('Notification' in window)) return;
      try {
        await Notification.requestPermission();
      } finally {
        updateNotifyPermissionUI();
      }
    });

    $('testNotifyBtn').addEventListener('click', async () => {
      if (!('Notification' in window)) {
        showToast('Браузер не поддерживает уведомления.', 'error');
        return;
      }
      if (Notification.permission === 'default') {
        await Notification.requestPermission();
        updateNotifyPermissionUI();
      }
      if (Notification.permission === 'granted') {
        sendBrowserNotification('Тест UzRailway Monitor', 'Уведомления о появлении ж/д билетов работают!', true);
        showToast('Тестовое уведомление отправлено', 'success');
      } else {
        showToast('Разрешите уведомления в настройках браузера.', 'error');
      }
    });

    $('browserNotifyToggle').addEventListener('change', (e) => {
      state.settings.browserNotify = e.target.checked;
      saveState();
    });

    $('soundEnabledToggle').addEventListener('change', (e) => {
      state.settings.soundEnabled = e.target.checked;
      saveState();
    });

    $('soundStyleSelect').addEventListener('change', (e) => {
      state.settings.soundStyle = e.target.value;
      saveState();
    });

    $('soundVolumeRange').addEventListener('input', (e) => {
      const val = Number(e.target.value);
      state.settings.soundVolume = val;
      $('volumeLabel').textContent = `${Math.round(val * 100)}%`;
      saveState();
    });

    $('testSoundBtn').addEventListener('click', () => {
      playAlertSound(true);
    });

    $('resetAllBtn').addEventListener('click', async () => {
      if (!confirm('Сбросить все маршруты, настройки и историю к значениям по умолчанию?')) return;
      if (serverAvailable) {
        try {
          const res = await fetch('/api/reset', { method: 'POST' });
          state = ensureStateShape(await res.json());
        } catch {
          state = makeDefaultState();
        }
      } else {
        state = makeDefaultState();
        localStorage.removeItem(STORAGE_KEY);
      }
      scheduleAllInitial();
      renderSettingsForms();
      renderAll();
      showToast('Данные сброшены', 'info');
    });

    // History
    $('historyFilterSelect').addEventListener('change', renderHistory);
    $('clearHistoryBtn').addEventListener('click', () => {
      state.history = [];
      saveState();
      renderAll();
      showToast('Журнал очищен', 'info');
    });
  }

  function scheduleAllInitial() {
    nextCheckMap.clear();
    const now = Date.now();
    state.watches.forEach((w, idx) => {
      // Первая проверка через 2-5 секунд, чтобы пользователь сразу увидел работу
      nextCheckMap.set(w.id, now + (2 + idx * 3) * 1000);
    });
  }

  function startScheduler() {
    setInterval(() => {
      const now = Date.now();
      updateCountdownUI();

      // Обновить счётчики на карточках без полной перерисовки DOM
      for (const w of state.watches) {
        const el = document.querySelector(`[data-countdown="${w.id}"]`);
        if (el) {
          const target = nextCheckMap.get(w.id);
          el.textContent = (w.enabled && state.settings.autoCheckEnabled && target)
            ? formatCountdown((target - now) / 1000)
            : '—';
        }
      }

      if (!state.settings.autoCheckEnabled) return;

      for (const w of state.watches) {
        if (!w.enabled || inFlightSet.has(w.id)) continue;
        const target = nextCheckMap.get(w.id);
        if (typeof target === 'number' && now >= target) {
          checkWatch(w, { manual: false });
        }
      }
    }, 1000);
  }

  async function init() {
    populateStations();
    await loadInitialState();
    const snap = await fetchSnapshotJson();
    if (!serverAvailable && snap && snap.generatedAt) {
      const badge = $('serverBadge');
      badge.textContent = 'GitHub Pages / results.json';
      badge.className = 'status-pill pill-online';
      if (window.location.hostname.endsWith('.github.io') && state.settings.mode === 'demo' && !localStorage.getItem(STORAGE_KEY)) {
        state.settings.mode = 'github_results';
      }
    }
    scheduleAllInitial();
    renderSettingsForms();
    renderAll();
    updateNotifyPermissionUI();
    bindEvents();
    startScheduler();
  }

  init();
})();
