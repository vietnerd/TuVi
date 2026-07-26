'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const bodyParser = require('body-parser');
const { makeRouter, secretsMatch } = require('./internalTriggers');

const SECRET = 'test-cron-secret-value';

function makeTestApp(opts = {}) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({ db: {}, firebaseAuth: {}, opts }));
  return app;
}

function startServer(app) {
  const server = http.createServer(app);
  server.listen(0);
  return server;
}
function closeServer(server) { return new Promise(r => server.close(r)); }

function post(server, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const data = JSON.stringify(body || {});
    const req = http.request({
      hostname: '127.0.0.1', port: addr.port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...headers },
    }, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

test('secretsMatch: identical strings match', () => {
  assert.equal(secretsMatch('abc123', 'abc123'), true);
});

test('secretsMatch: different strings do not match', () => {
  assert.equal(secretsMatch('abc123', 'xyz789'), false);
});

test('secretsMatch: different-length strings do not match (no throw)', () => {
  assert.equal(secretsMatch('short', 'a-much-longer-secret'), false);
});

test('secretsMatch: missing values do not match', () => {
  assert.equal(secretsMatch(undefined, 'abc'), false);
  assert.equal(secretsMatch('abc', undefined), false);
});

test('POST /internal/send-renewal-reminders: CRON_SECRET unset in env -> 401', async () => {
  delete process.env.CRON_SECRET;
  const server = startServer(makeTestApp());
  try {
    const res = await post(server, '/api/internal/send-renewal-reminders', {}, { 'X-Internal-Secret': 'anything' });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'UNAUTHORIZED');
  } finally { await closeServer(server); }
});

test('POST /internal/send-renewal-reminders: wrong secret -> 401', async () => {
  process.env.CRON_SECRET = SECRET;
  const server = startServer(makeTestApp());
  try {
    const res = await post(server, '/api/internal/send-renewal-reminders', {}, { 'X-Internal-Secret': 'wrong' });
    assert.equal(res.status, 401);
  } finally { await closeServer(server); delete process.env.CRON_SECRET; }
});

test('POST /internal/send-renewal-reminders: missing secret header -> 401', async () => {
  process.env.CRON_SECRET = SECRET;
  const server = startServer(makeTestApp());
  try {
    const res = await post(server, '/api/internal/send-renewal-reminders', {});
    assert.equal(res.status, 401);
  } finally { await closeServer(server); delete process.env.CRON_SECRET; }
});

test('POST /internal/send-renewal-reminders: email not configured -> 503', async () => {
  process.env.CRON_SECRET = SECRET;
  const server = startServer(makeTestApp({ isEmailConfigured: () => false }));
  try {
    const res = await post(server, '/api/internal/send-renewal-reminders', {}, { 'X-Internal-Secret': SECRET });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'EMAIL_NOT_CONFIGURED');
  } finally { await closeServer(server); delete process.env.CRON_SECRET; }
});

test('POST /internal/send-renewal-reminders: correct secret + configured email -> 200 with counts', async () => {
  process.env.CRON_SECRET = SECRET;
  const server = startServer(makeTestApp({
    isEmailConfigured: () => true,
    sendEmail: async () => {},
    getPayerEmail: async () => 'user@example.com',
    findCandidates: async () => [],
  }));
  try {
    const res = await post(server, '/api/internal/send-renewal-reminders', {}, { 'X-Internal-Secret': SECRET });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { sent: 0, skipped: 0, failed: 0 });
  } finally { await closeServer(server); delete process.env.CRON_SECRET; }
});
