'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { makeRouter, clean, parseLimit } = require('./admin');

function build(overrides = {}) {
  const events = [];
  const app = express();
  const opts = {
    sessionAuth: (req, _res, next) => { req.auth = { uid: 'admin-1' }; next(); },
    requireAdmin: (req, _res, next) => { req.adminUser = { uid: 'admin-1', email: 'support@tuviai.net' }; next(); },
    rateLimiter: (_req, _res, next) => next(),
    audit: async event => { events.push(event); },
    loadCustomer: async input => ({ account: { uid: input.uid || 'customer-1', email: input.email || 'a@example.com' } }),
    loadPurchases: async () => [{ id: 'p1' }],
    loadPromos: async () => [{ id: 'promo1' }],
    loadMetrics: async () => ({ users: { total: 2 } }),
    ...overrides,
  };
  app.use('/api', makeRouter({ db: {}, firebaseAuth: {}, opts }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  return { app, events };
}

test('admin routes run session and admin gates before returning operator info', async () => {
  const { app, events } = build();
  const res = await request(app).get('/api/admin/me');
  assert.equal(res.status, 200);
  assert.equal(res.body.email, 'support@tuviai.net');
  assert.equal(events[0].action, 'admin.me');
});

test('customer lookup requires exactly one uid or email', async () => {
  const { app } = build();
  assert.equal((await request(app).get('/api/admin/customer')).status, 400);
  assert.equal((await request(app).get('/api/admin/customer?uid=u1&email=a%40b.com')).status, 400);
});

test('customer lookup audits resolved uid without the searched email', async () => {
  const { app, events } = build();
  const res = await request(app).get('/api/admin/customer?email=Person%40Example.com');
  assert.equal(res.status, 200);
  assert.equal(res.body.account.email, 'person@example.com');
  assert.deepEqual(events[0], { adminUid: 'admin-1', action: 'customer.lookup', targetUid: 'customer-1' });
  assert.equal(JSON.stringify(events).includes('Person'), false);
});

test('customer lookup returns 404 for an unknown Firebase account', async () => {
  const { app } = build({
    loadCustomer: async () => { throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' }); },
  });
  const res = await request(app).get('/api/admin/customer?uid=missing');
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'CUSTOMER_NOT_FOUND');
});

test('list endpoints validate limit and write read audit events', async () => {
  const { app, events } = build();
  assert.equal((await request(app).get('/api/admin/purchases?limit=0')).status, 400);
  assert.equal((await request(app).get('/api/admin/promos?limit=101')).status, 400);
  assert.equal((await request(app).get('/api/admin/purchases?limit=25')).status, 200);
  assert.equal((await request(app).get('/api/admin/promos?limit=25')).status, 200);
  assert.equal((await request(app).get('/api/admin/metrics')).status, 200);
  assert.deepEqual(events.map(x => x.action), ['purchases.list', 'promos.list', 'metrics.read']);
});

test('helpers serialize Firestore timestamps and constrain list limits', () => {
  const value = clean({ when: { toDate: () => new Date('2026-07-18T00:00:00Z') }, nested: [new Date('2026-07-17T00:00:00Z')] });
  assert.deepEqual(value, { when: '2026-07-18T00:00:00.000Z', nested: ['2026-07-17T00:00:00.000Z'] });
  assert.equal(parseLimit(undefined), 50);
  assert.equal(parseLimit('100'), 100);
  assert.equal(parseLimit('1.5'), null);
});
