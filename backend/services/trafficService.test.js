'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const {
  vnDateKey,
  vnHourKey,
  classifyDevice,
  classifyPage,
  classifyApi,
  makeTrafficTracker,
  loadTrafficReport,
} = require('./trafficService');

test('Vietnam timezone date/hour helpers convert UTC to Asia/Ho_Chi_Minh (UTC+7)', () => {
  // 2026-11-28 20:30:00 UTC -> 2026-11-29 03:30:00 VN
  const d = new Date('2026-11-28T20:30:00Z');
  assert.equal(vnDateKey(d), '2026-11-29');
  assert.equal(vnHourKey(d), '03');
});

test('classifyDevice distinguishes mobile, desktop, and bots', () => {
  assert.equal(classifyDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'mobile');
  assert.equal(classifyDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0'), 'desktop');
  assert.equal(classifyDevice('Mozilla/5.0 (compatible; Googlebot/2.1)'), 'bot');
  assert.equal(classifyDevice('curl/8.4.0'), 'bot');
  assert.equal(classifyDevice(''), 'bot');
});

test('classifyPage and classifyApi map product routes and skip admin/static assets', () => {
  assert.equal(classifyPage('/'), 'landing');
  assert.equal(classifyPage('/app/'), 'app');
  assert.equal(classifyPage('/iching/'), 'iching');
  assert.equal(classifyPage('/phongthuynha/'), 'phongthuynha');
  assert.equal(classifyPage('/phongthuy/'), 'phongthuy');
  assert.equal(classifyPage('/explore/'), 'explore');
  assert.equal(classifyPage('/app/almanac.css'), null);
  assert.equal(classifyPage('/admin/'), null);

  assert.equal(classifyApi('GET', '/api/astro/ziwei'), 'ziwei');
  assert.equal(classifyApi('POST', '/api/iching/interpret'), 'iching');
  assert.equal(classifyApi('POST', '/api/profiles/current/free-answer'), 'free_answer');
  assert.equal(classifyApi('POST', '/api/profiles/p1/question-answer'), 'paid_answer');
  assert.equal(classifyApi('POST', '/api/house/analyze'), 'house_analyze');
  assert.equal(classifyApi('POST', '/api/checkout/bank-qr/order'), 'checkout');
  assert.equal(classifyApi('GET', '/api/admin/metrics'), null);
});

test('makeTrafficTracker buffers hits and flushes nested increment payload to Firestore', async () => {
  const writes = [];
  const db = {
    collection: (col) => ({
      doc: (id) => ({
        set: async (payload, opts) => { writes.push({ col, id, payload, opts }); },
      }),
    }),
  };
  const fixedNow = new Date('2026-11-28T05:00:00Z'); // 12:00 VN
  const tracker = makeTrafficTracker(db, {
    flushIntervalMs: 0,
    getNow: () => fixedNow,
    increment: (n) => ({ _inc: n }),
  });

  function simulate(method, path, ua, statusCode = 200) {
    const req = { method, path, headers: { 'user-agent': ua } };
    const res = new EventEmitter();
    res.statusCode = statusCode;
    let nextCalled = false;
    tracker.middleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    res.emit('finish');
  }

  simulate('GET', '/app/', 'Mozilla/5.0 (iPhone; Mobile)', 200);
  simulate('GET', '/app/', 'Mozilla/5.0 (Windows NT 10.0)', 200);
  simulate('POST', '/api/iching/interpret', 'Mozilla/5.0 (iPhone; Mobile)', 502);

  await tracker.flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].col, 'traffic_daily');
  assert.equal(writes[0].id, '2026-11-28');
  assert.deepEqual(writes[0].opts, { merge: true });
  assert.deepEqual(writes[0].payload.totalPageViews, { _inc: 2 });
  assert.deepEqual(writes[0].payload.pages.app, { _inc: 2 });
  assert.deepEqual(writes[0].payload.devices.mobile, { _inc: 1 });
  assert.deepEqual(writes[0].payload.devices.desktop, { _inc: 1 });
  assert.deepEqual(writes[0].payload.hours.h12, { _inc: 2 });
  assert.deepEqual(writes[0].payload.totalApiHits, { _inc: 1 });
  assert.deepEqual(writes[0].payload.api.iching, { _inc: 1 });
  assert.deepEqual(writes[0].payload.errors5xx, { _inc: 1 });
});

test('loadTrafficReport aggregates daily traffic, sessions, purchases, and new users', async () => {
  const now = new Date('2026-11-28T10:00:00Z'); // 2026-11-28 17:00 VN
  const docsMap = new Map([
    ['traffic_daily/2026-11-28', {
      totalPageViews: 42,
      totalApiHits: 15,
      errors4xx: 2,
      errors5xx: 1,
      pages: { app: 30, iching: 12 },
      api: { ziwei: 10, iching: 5 },
      devices: { mobile: 28, desktop: 12, bot: 2 },
      hours: { h16: 18, h17: 24 },
    }],
  ]);
  const db = {
    collection: (col) => ({
      doc: (id) => ({
        get: async () => {
          const v = docsMap.get(`${col}/${id}`);
          return { exists: v !== undefined, data: () => v };
        },
      }),
      where: () => ({
        limit: () => ({
          get: async () => ({
            docs: col === 'sessions'
              ? [{ data: () => ({ created_at: new Date('2026-11-28T09:00:00Z') }) }]
              : [],
          }),
        }),
      }),
      orderBy: () => ({
        limit: () => ({
          get: async () => ({
            docs: col === 'purchases'
              ? [{ data: () => ({ status: 'paid', paidAt: new Date('2026-11-28T09:30:00Z') }) }]
              : [],
          }),
        }),
      }),
    }),
  };
  const firebaseAuth = {
    listUsers: async () => ({
      users: [{ metadata: { creationTime: '2026-11-28T08:00:00Z' } }],
    }),
  };

  const report = await loadTrafficReport(db, { days: 7, now, firebaseAuth });
  assert.equal(report.days, 7);
  assert.equal(report.daily.length, 7);
  assert.equal(report.totals.pageViews, 42);
  assert.equal(report.totals.apiHits, 15);
  assert.equal(report.totals.sessions, 1);
  assert.equal(report.totals.paidOrders, 1);
  assert.equal(report.totals.newUsers, 1);
  assert.equal(report.today.pageViews, 42);
  assert.equal(report.todayHourly.length, 24);
  assert.equal(report.todayHourly[17].views, 24);
});
