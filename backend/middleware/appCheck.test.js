'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { makeAppCheckMiddleware } = require('./appCheck');

function makeRes() {
  const res = { statusCode: null, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json   = (b) => { res.body = b; return res; };
  return res;
}

const silentLog = { warn: () => {}, info: () => {} };

function makeSpyLog() {
  const calls = { warn: [], info: [] };
  return {
    calls,
    warn: (msg) => calls.warn.push(msg),
    info: (msg) => calls.info.push(msg),
  };
}

test('monitor mode: missing token warns and passes through', async () => {
  const mw = makeAppCheckMiddleware({ verifyToken: async () => { throw new Error('should not be called'); } }, { log: silentLog });
  const res = makeRes();
  let nexted = false;
  await mw({ get: () => undefined, method: 'POST', originalUrl: '/x' }, res, () => { nexted = true; });
  assert.equal(nexted, true);
  assert.equal(res.statusCode, null);
});

test('monitor mode: invalid token warns and passes through', async () => {
  const mw = makeAppCheckMiddleware({ verifyToken: async () => { throw Object.assign(new Error('bad'), { code: 'app-check/invalid' }); } }, { log: silentLog });
  const res = makeRes();
  let nexted = false;
  await mw({ get: () => 'bad-token', method: 'POST', originalUrl: '/x' }, res, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('enforce mode: missing token → 401 APP_CHECK_REQUIRED', async () => {
  const mw = makeAppCheckMiddleware({ verifyToken: async () => ({}) }, { enforce: true, log: silentLog });
  const res = makeRes();
  let nexted = false;
  await mw({ get: () => undefined, method: 'POST', originalUrl: '/x' }, res, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'APP_CHECK_REQUIRED');
});

test('enforce mode: invalid token → 401 APP_CHECK_REQUIRED', async () => {
  const mw = makeAppCheckMiddleware({ verifyToken: async () => { throw new Error('bad'); } }, { enforce: true, log: silentLog });
  const res = makeRes();
  let nexted = false;
  await mw({ get: () => 'bad-token', method: 'POST', originalUrl: '/x' }, res, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(res.statusCode, 401);
});

test('enforce mode: valid token passes and verifyToken receives it', async () => {
  let seen = null;
  const mw = makeAppCheckMiddleware({ verifyToken: async (t) => { seen = t; return { appId: 'x' }; } }, { enforce: true, log: silentLog });
  const res = makeRes();
  let nexted = false;
  await mw({ get: (h) => h === 'X-Firebase-AppCheck' ? 'good-token' : undefined, method: 'POST', originalUrl: '/x' }, res, () => { nexted = true; });
  assert.equal(nexted, true);
  assert.equal(seen, 'good-token');
  assert.equal(res.statusCode, null);
});

// ── Metrics: every outcome must be logged, in both monitor and enforce mode ──

test('metrics: missing token logs app_check_missing in monitor mode', async () => {
  const spy = makeSpyLog();
  const mw = makeAppCheckMiddleware({ verifyToken: async () => ({}) }, { log: spy });
  await mw({ get: () => undefined, method: 'POST', originalUrl: '/api/iching/interpret' }, makeRes(), () => {});
  assert.equal(spy.calls.warn.length, 1);
  const parsed = JSON.parse(spy.calls.warn[0]);
  assert.equal(parsed.event, 'app_check_missing');
  assert.equal(parsed.route, '/api/iching/interpret');
  assert.equal(parsed.enforce, false);
});

test('metrics: missing token logs app_check_missing in enforce mode too (not just monitor)', async () => {
  const spy = makeSpyLog();
  const mw = makeAppCheckMiddleware({ verifyToken: async () => ({}) }, { enforce: true, log: spy });
  await mw({ get: () => undefined, method: 'POST', originalUrl: '/api/iching/interpret' }, makeRes(), () => {});
  assert.equal(spy.calls.warn.length, 1);
  assert.equal(JSON.parse(spy.calls.warn[0]).event, 'app_check_missing');
});

test('metrics: invalid token logs app_check_invalid with the failure reason', async () => {
  const spy = makeSpyLog();
  const mw = makeAppCheckMiddleware({ verifyToken: async () => { throw Object.assign(new Error('bad'), { code: 'app-check/invalid-token' }); } }, { log: spy });
  await mw({ get: () => 'bad-token', method: 'POST', originalUrl: '/api/vision/analyze' }, makeRes(), () => {});
  assert.equal(spy.calls.warn.length, 1);
  const parsed = JSON.parse(spy.calls.warn[0]);
  assert.equal(parsed.event, 'app_check_invalid');
  assert.equal(parsed.reason, 'app-check/invalid-token');
});

test('metrics: valid token logs app_check_valid (previously never logged at all)', async () => {
  const spy = makeSpyLog();
  const mw = makeAppCheckMiddleware({ verifyToken: async () => ({ appId: 'x' }) }, { log: spy });
  await mw({ get: () => 'good-token', method: 'POST', originalUrl: '/api/compatibility/analyze' }, makeRes(), () => {});
  assert.equal(spy.calls.info.length, 1);
  const parsed = JSON.parse(spy.calls.info[0]);
  assert.equal(parsed.event, 'app_check_valid');
  assert.equal(parsed.route, '/api/compatibility/analyze');
  assert.equal(spy.calls.warn.length, 0);
});

test('metrics: route in the log strips query string', async () => {
  const spy = makeSpyLog();
  const mw = makeAppCheckMiddleware({ verifyToken: async () => ({}) }, { log: spy });
  await mw({ get: () => undefined, method: 'GET', originalUrl: '/api/iching/status?foo=bar' }, makeRes(), () => {});
  assert.equal(JSON.parse(spy.calls.warn[0]).route, '/api/iching/status');
});
