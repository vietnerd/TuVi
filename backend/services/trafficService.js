'use strict';

const admin = require('firebase-admin');

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const COLLECTION = 'traffic_daily';
const DEFAULT_FLUSH_MS = 10_000;
const MAX_PENDING_HITS = 200;

const BOT_RE = /bot|crawler|spider|slurp|googlebot|bingbot|facebookexternalhit|curl|wget|python-requests|go-http-client|headless|uptime|pingdom|lighthouse/i;
const MOBILE_RE = /android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini/i;

function vnDateKey(date = new Date()) {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

function vnHourKey(date = new Date()) {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return String(shifted.getUTCHours()).padStart(2, '0');
}

function classifyDevice(userAgent) {
  const ua = String(userAgent || '');
  if (!ua || BOT_RE.test(ua)) return 'bot';
  if (MOBILE_RE.test(ua)) return 'mobile';
  return 'desktop';
}

function classifyPage(pathname) {
  if (pathname === '/' || pathname === '/index.html') return 'landing';
  if (pathname === '/app' || pathname === '/app/' || pathname === '/app/index.html') return 'app';
  if (pathname === '/iching' || pathname === '/iching/' || pathname === '/iching/index.html') return 'iching';
  if (pathname === '/phongthuynha' || pathname === '/phongthuynha/' || pathname === '/phongthuynha/index.html') return 'phongthuynha';
  if (pathname === '/phongthuy' || pathname === '/phongthuy/' || pathname === '/phongthuy/index.html') return 'phongthuy';
  if (pathname === '/explore' || pathname === '/explore/' || pathname === '/explore/index.html') return 'explore';
  if (/^\/(terms|privacy|unsubscribe|forgot-password|verify-email)\/?$/.test(pathname)) return 'legal';
  return null;
}

function classifyApi(method, pathname) {
  if (pathname.startsWith('/api/admin')) return null;
  if (pathname === '/api/astro/ziwei') return 'ziwei';
  if (pathname === '/api/iching/interpret') return 'iching';
  if (/^\/api\/profiles\/[^/]+\/free-answer$/.test(pathname)) return 'free_answer';
  if (/^\/api\/profiles\/[^/]+\/question-answer$/.test(pathname)) return 'paid_answer';
  if (/^\/api\/profiles\/[^/]+\/previews$/.test(pathname)) return 'previews';
  if (pathname === '/api/house/analyze') return 'house_analyze';
  if (pathname === '/api/land/analyze') return 'land_analyze';
  if (pathname === '/api/land/geometry') return 'land_geometry';
  if (pathname === '/api/compatibility/analyze') return 'compat';
  if (pathname === '/api/vision/analyze') return 'vision';
  if (pathname.startsWith('/api/checkout/')) return 'checkout';
  if (pathname.startsWith('/api/webhooks/')) return 'webhook';
  if (pathname === '/api/auth/session' && method === 'POST') return 'session_login';
  if (pathname === '/api/readings' || pathname === '/api/transit') return 'explore_ai';
  return null;
}

/**
 * Creates a low-overhead buffered traffic tracker + Express middleware.
 * Accumulates page views, API calls, device split, hourly buckets, and status
 * error counts in memory and flushes atomically to `traffic_daily/{YYYY-MM-DD}`
 * using Firestore FieldValue.increment() — zero added latency per request and
 * safe across horizontally scaled Cloud Run instances.
 */
function makeTrafficTracker(db, {
  flushIntervalMs = DEFAULT_FLUSH_MS,
  getNow = () => new Date(),
  increment = (n) => admin.firestore.FieldValue.increment(n),
  log = console,
} = {}) {
  // Map<dateKey, Map<dotField, number>>
  const buffer = new Map();
  let pendingTotal = 0;
  let flushing = false;

  function bump(dateKey, field, delta = 1) {
    let dayMap = buffer.get(dateKey);
    if (!dayMap) {
      dayMap = new Map();
      buffer.set(dateKey, dayMap);
    }
    dayMap.set(field, (dayMap.get(field) || 0) + delta);
    pendingTotal += delta;
  }

  async function flush() {
    if (flushing || buffer.size === 0) return;
    flushing = true;
    const snapshot = new Map();
    for (const [dateKey, dayMap] of buffer.entries()) {
      snapshot.set(dateKey, new Map(dayMap));
    }
    buffer.clear();
    pendingTotal = 0;

    try {
      const now = getNow();
      await Promise.all([...snapshot.entries()].map(async ([dateKey, dayMap]) => {
        const ref = db.collection(COLLECTION).doc(dateKey);
        // Build nested object so .set(..., { merge: true }) creates the doc if
        // absent and increments every counter atomically without dot-path quirks.
        const payload = { date: dateKey, updatedAt: now };
        for (const [dotKey, count] of dayMap.entries()) {
          const parts = dotKey.split('.');
          let target = payload;
          for (let i = 0; i < parts.length - 1; i++) {
            if (!target[parts[i]]) target[parts[i]] = {};
            target = target[parts[i]];
          }
          target[parts[parts.length - 1]] = increment(count);
        }
        await ref.set(payload, { merge: true });
      }));
    } catch (err) {
      log.warn('[traffic] flush error:', err && err.message);
    } finally {
      flushing = false;
    }
  }

  let timer = null;
  if (flushIntervalMs > 0) {
    timer = setInterval(() => { flush().catch(() => {}); }, flushIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function middleware(req, res, next) {
    const pathname = (req.path || '/').split('?')[0];
    const pageKey = req.method === 'GET' ? classifyPage(pathname) : null;
    const apiKey = classifyApi(req.method, pathname);

    if (!pageKey && !apiKey) return next();

    const now = getNow();
    const dateKey = vnDateKey(now);
    const hourKey = vnHourKey(now);
    const device = classifyDevice(req.headers['user-agent']);

    res.on('finish', () => {
      if (pageKey) {
        bump(dateKey, 'totalPageViews', 1);
        bump(dateKey, `pages.${pageKey}`, 1);
        bump(dateKey, `devices.${device}`, 1);
        bump(dateKey, `hours.h${hourKey}`, 1);
      }
      if (apiKey) {
        bump(dateKey, 'totalApiHits', 1);
        bump(dateKey, `api.${apiKey}`, 1);
      }
      if (res.statusCode >= 500) {
        bump(dateKey, 'errors5xx', 1);
      } else if (res.statusCode >= 400) {
        bump(dateKey, 'errors4xx', 1);
      }
      if (pendingTotal >= MAX_PENDING_HITS) {
        flush().catch(() => {});
      }
    });

    return next();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { middleware, flush, stop, _buffer: buffer };
}

function buildDateRange(days, now = new Date()) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 14));
  const keys = [];
  for (let i = safeDays - 1; i >= 0; i--) {
    keys.push(vnDateKey(new Date(now.getTime() - i * 24 * 60 * 60 * 1000)));
  }
  return keys;
}

function toDate(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Loads traffic analytics for the last N days, combining real-time buffered
 * page/API metrics from `traffic_daily` with historical session/purchase/signup
 * counts so the dashboard has useful data immediately from day 1.
 */
async function loadTrafficReport(db, { days = 14, now = new Date(), firebaseAuth = null } = {}) {
  const dateKeys = buildDateRange(days, now);
  const startKey = dateKeys[0];
  const cutoff = new Date(now.getTime() - dateKeys.length * 24 * 60 * 60 * 1000);

  const dayMap = new Map(dateKeys.map(date => [date, {
    date,
    pageViews: 0,
    apiHits: 0,
    sessions: 0,
    paidOrders: 0,
    newUsers: 0,
    errors4xx: 0,
    errors5xx: 0,
    pages: {},
    api: {},
    devices: { mobile: 0, desktop: 0, bot: 0 },
    hours: {},
  }]));

  // 1. Read traffic_daily docs for the window
  const trafficSnaps = await Promise.all(
    dateKeys.map(k => db.collection(COLLECTION).doc(k).get().catch(() => null)),
  );
  for (let i = 0; i < dateKeys.length; i++) {
    const snap = trafficSnaps[i];
    if (!snap || !snap.exists) continue;
    const d = snap.data() || {};
    const row = dayMap.get(dateKeys[i]);
    row.pageViews = Number(d.totalPageViews || 0);
    row.apiHits = Number(d.totalApiHits || 0);
    row.errors4xx = Number(d.errors4xx || 0);
    row.errors5xx = Number(d.errors5xx || 0);
    row.pages = d.pages && typeof d.pages === 'object' ? { ...d.pages } : {};
    row.api = d.api && typeof d.api === 'object' ? { ...d.api } : {};
    row.devices = {
      mobile: Number(d.devices?.mobile || 0),
      desktop: Number(d.devices?.desktop || 0),
      bot: Number(d.devices?.bot || 0),
    };
    row.hours = d.hours && typeof d.hours === 'object' ? { ...d.hours } : {};
  }

  // 2. Read recent sessions (created_at >= cutoff) to show real visitor activity
  try {
    const sessionSnap = await db.collection('sessions')
      .where('created_at', '>=', cutoff)
      .limit(2000)
      .get();
    for (const doc of sessionSnap.docs) {
      const created = toDate(doc.data().created_at);
      if (!created) continue;
      const key = vnDateKey(created);
      const row = dayMap.get(key);
      if (row) row.sessions += 1;
    }
  } catch (_) { /* index/query optional in unit mocks */ }

  // 3. Read recent paid purchases in window
  try {
    const purchaseSnap = await db.collection('purchases')
      .orderBy('createdAt', 'desc')
      .limit(500)
      .get();
    for (const doc of purchaseSnap.docs) {
      const p = doc.data();
      if (p.status !== 'paid') continue;
      const paidDate = toDate(p.paidAt || p.createdAt);
      if (!paidDate || paidDate < cutoff) continue;
      const row = dayMap.get(vnDateKey(paidDate));
      if (row) row.paidOrders += 1;
    }
  } catch (_) { /* optional */ }

  // 4. Count new Firebase signups in window (lightweight, total users is small)
  if (firebaseAuth && typeof firebaseAuth.listUsers === 'function') {
    try {
      let pageToken;
      let scanned = 0;
      do {
        const page = await firebaseAuth.listUsers(1000, pageToken);
        for (const u of page.users) {
          const created = toDate(u.metadata && u.metadata.creationTime);
          if (!created || created < cutoff) continue;
          const row = dayMap.get(vnDateKey(created));
          if (row) row.newUsers += 1;
        }
        scanned += page.users.length;
        pageToken = page.pageToken;
      } while (pageToken && scanned < 10000);
    } catch (_) { /* optional */ }
  }

  const daily = dateKeys.map(k => dayMap.get(k));
  const totals = {
    pageViews: 0,
    apiHits: 0,
    sessions: 0,
    paidOrders: 0,
    newUsers: 0,
    errors4xx: 0,
    errors5xx: 0,
    devices: { mobile: 0, desktop: 0, bot: 0 },
    pages: {},
    api: {},
  };

  for (const row of daily) {
    totals.pageViews += row.pageViews;
    totals.apiHits += row.apiHits;
    totals.sessions += row.sessions;
    totals.paidOrders += row.paidOrders;
    totals.newUsers += row.newUsers;
    totals.errors4xx += row.errors4xx;
    totals.errors5xx += row.errors5xx;
    totals.devices.mobile += row.devices.mobile;
    totals.devices.desktop += row.devices.desktop;
    totals.devices.bot += row.devices.bot;
    for (const [k, v] of Object.entries(row.pages)) {
      totals.pages[k] = (totals.pages[k] || 0) + Number(v || 0);
    }
    for (const [k, v] of Object.entries(row.api)) {
      totals.api[k] = (totals.api[k] || 0) + Number(v || 0);
    }
  }

  const todayRow = daily[daily.length - 1] || null;
  const todayHourly = Array.from({ length: 24 }, (_, h) => {
    const key = `h${String(h).padStart(2, '0')}`;
    return { hour: h, views: Number(todayRow?.hours?.[key] || 0) };
  });

  return {
    days: dateKeys.length,
    timezone: 'Asia/Ho_Chi_Minh',
    startDate: startKey,
    endDate: dateKeys[dateKeys.length - 1],
    computedAt: now.toISOString(),
    totals,
    today: todayRow ? {
      date: todayRow.date,
      pageViews: todayRow.pageViews,
      apiHits: todayRow.apiHits,
      sessions: todayRow.sessions,
      newUsers: todayRow.newUsers,
      paidOrders: todayRow.paidOrders,
    } : null,
    todayHourly,
    daily: daily.map(({ hours: _hours, ...rest }) => rest),
  };
}

module.exports = {
  COLLECTION,
  vnDateKey,
  vnHourKey,
  classifyDevice,
  classifyPage,
  classifyApi,
  makeTrafficTracker,
  loadTrafficReport,
};
