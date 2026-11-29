'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { makeRouter, clean, parseLimit } = require('./admin');

function build(overrides = {}, { db = {}, firebaseAuth = {} } = {}) {
  const events = [];
  const app = express();
  app.use(express.json());
  const opts = {
    sessionAuth: (req, _res, next) => { req.auth = { uid: 'admin-1' }; next(); },
    requireAdmin: (req, _res, next) => { req.adminUser = { uid: 'admin-1', email: 'support@tuviai.net', customClaims: { isAdmin: true } }; next(); },
    requireSuperAdmin: (req, res, next) => {
      if (req.adminUser?.customClaims?.isSuperAdmin === true) return next();
      return res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED' });
    },
    rateLimiter: (_req, _res, next) => next(),
    audit: async event => { events.push(event); },
    loadCustomer: async input => ({ account: { uid: input.uid || 'customer-1', email: input.email || 'a@example.com' } }),
    loadUsers: async ({ filter, q }) => ({ total: 3, filtered: 1, counts: { all: 3, verified: 2, anonymous: 1, paid: 1, disabled: 0 }, users: [{ uid: 'u1', email: 'a@example.com', filter, q }] }),
    loadPurchases: async () => [{ id: 'p1' }],
    loadPromos: async () => [{ id: 'promo1' }],
    loadMetrics: async () => ({ users: { total: 2 } }),
    loadTraffic: async ({ days }) => ({ days, totals: { pageViews: 10 }, daily: [] }),
    loadAdmins: async () => [{ uid: 'admin-1', email: 'support@tuviai.net', isSuperAdmin: true }],
    loadAuditLogs: async () => [{ id: 'a1', action: 'admin.me' }],
    ...overrides,
  };
  app.use('/api', makeRouter({ db, firebaseAuth, opts }));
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

test('traffic endpoint validates days and returns traffic report for admins', async () => {
  const { app, events } = build();
  assert.equal((await request(app).get('/api/admin/traffic?days=0')).status, 400);
  assert.equal((await request(app).get('/api/admin/traffic?days=91')).status, 400);
  const res = await request(app).get('/api/admin/traffic?days=7');
  assert.equal(res.status, 200);
  assert.equal(res.body.days, 7);
  assert.equal(res.body.totals.pageViews, 10);
  assert.equal(events[0].action, 'traffic.read');
});

test('super admin routes reject regular admin and allow super admin mutations with audit logs', async () => {
  const { app: regularApp } = build();
  assert.equal((await request(regularApp).get('/api/admin/admins')).status, 403);
  assert.equal((await request(regularApp).get('/api/admin/audit-logs')).status, 403);

  const claimUpdates = [];
  const userUpdates = [];
  const deletedUids = [];
  const promoStore = new Map([['abcdef0123456789', { status: 'active' }]]);
  const db = {
    collection: (col) => ({
      doc: (id) => ({
        get: async () => ({ exists: col === 'promo_codes' && promoStore.has(id), data: () => promoStore.get(id) }),
        update: async (patch) => { promoStore.set(id, { ...promoStore.get(id), ...patch }); },
        delete: async () => {},
        collection: () => ({ get: async () => ({ docs: [] }) }),
      }),
      where: () => ({ get: async () => ({ docs: [] }) }),
    }),
  };
  const firebaseAuth = {
    getUserByEmail: async (email) => ({ uid: 'u-target', email, emailVerified: true, disabled: false, customClaims: {} }),
    getUser: async (uid) => ({
      uid,
      email: uid === 'u-super2' ? 'other-super@tuviai.net' : 'cust@example.com',
      emailVerified: true,
      disabled: false,
      customClaims: uid === 'u-super2' ? { isAdmin: true, isSuperAdmin: true } : {},
    }),
    setCustomUserClaims: async (uid, claims) => { claimUpdates.push({ uid, claims }); },
    updateUser: async (uid, patch) => { userUpdates.push({ uid, patch }); },
    deleteUser: async (uid) => { deletedUids.push(uid); },
    revokeRefreshTokens: async () => {},
  };
  const { app: superApp, events } = build({
    requireAdmin: (req, _res, next) => {
      req.adminUser = { uid: 'admin-1', email: 'support@tuviai.net', customClaims: { isAdmin: true, isSuperAdmin: true } };
      next();
    },
  }, { db, firebaseAuth });

  const me = await request(superApp).get('/api/admin/me');
  assert.equal(me.body.isSuperAdmin, true);

  const roleRes = await request(superApp).post('/api/admin/admins/role').send({ email: 'newadmin@example.com', role: 'admin' });
  assert.equal(roleRes.status, 200);
  assert.deepEqual(claimUpdates[0], { uid: 'u-target', claims: { isAdmin: true } });

  const promoRes = await request(superApp).post('/api/admin/promos/abcdef0123456789/status').send({ status: 'disabled' });
  assert.equal(promoRes.status, 200);
  assert.equal(promoStore.get('abcdef0123456789').status, 'disabled');

  const disableRes = await request(superApp).post('/api/admin/customer/u-cust/disable').send({ disabled: true });
  assert.equal(disableRes.status, 200);
  assert.deepEqual(userUpdates[0], { uid: 'u-cust', patch: { disabled: true } });

  const selfDisable = await request(superApp).post('/api/admin/customer/admin-1/disable').send({ disabled: true });
  assert.equal(selfDisable.status, 400);
  assert.equal(selfDisable.body.error, 'CANNOT_DISABLE_SELF');

  assert.equal((await request(regularApp).delete('/api/admin/customer/u-cust')).status, 403);
  assert.equal((await request(superApp).delete('/api/admin/customer/admin-1')).status, 400);
  assert.equal((await request(superApp).delete('/api/admin/customer/u-super2')).status, 403);

  const delRes = await request(superApp).delete('/api/admin/customer/u-cust');
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deleted, true);
  assert.deepEqual(deletedUids, ['u-cust']);

  assert.ok(events.some(e => e.action === 'superadmin.role.update'));
  assert.ok(events.some(e => e.action === 'superadmin.promo.status'));
  assert.ok(events.some(e => e.action === 'superadmin.customer.disable'));
  assert.ok(events.some(e => e.action === 'superadmin.customer.delete'));
});

test('users list endpoint validates filter/limit/sort/page and loadUsersList paginates & sorts', async () => {
  const { loadUsersList } = require('./admin');
  const { app, events } = build();
  assert.equal((await request(app).get('/api/admin/users?filter=bogus')).status, 400);
  assert.equal((await request(app).get('/api/admin/users?limit=0')).status, 400);
  assert.equal((await request(app).get('/api/admin/users?sort=bogus')).status, 400);
  assert.equal((await request(app).get('/api/admin/users?order=sideways')).status, 400);
  assert.equal((await request(app).get('/api/admin/users?page=0')).status, 400);
  const res = await request(app).get('/api/admin/users?filter=verified&q=example&sort=email&order=asc&page=1&limit=25');
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 3);
  assert.equal(events[0].action, 'users.list');

  const db = {
    collection: () => ({
      orderBy: () => ({
        limit: () => ({
          get: async () => ({ docs: [{ data: () => ({ status: 'paid', uid: 'u-paid' }) }] }),
        }),
      }),
    }),
  };
  const firebaseAuth = {
    listUsers: async () => ({
      users: [
        { uid: 'u-anon', email: null, emailVerified: false, disabled: false, providerData: [], metadata: { creationTime: '2026-11-01T00:00:00Z', lastSignInTime: '2026-11-01T00:00:00Z' } },
        { uid: 'u-paid', email: 'buyer@tuviai.net', emailVerified: true, disabled: false, providerData: [{ providerId: 'google.com' }], metadata: { creationTime: '2026-11-02T00:00:00Z', lastSignInTime: '2026-11-28T00:00:00Z' } },
        { uid: 'u-adm', email: 'alpha@tuviai.net', emailVerified: true, disabled: false, customClaims: { isAdmin: true }, providerData: [{ providerId: 'google.com' }], metadata: { creationTime: '2026-11-05T00:00:00Z', lastSignInTime: '2026-11-10T00:00:00Z' } },
      ],
    }),
  };
  const all = await loadUsersList(db, firebaseAuth, { filter: 'all', limit: 2, page: 1 });
  assert.equal(all.counts.all, 3);
  assert.equal(all.counts.verified, 2);
  assert.equal(all.counts.anonymous, 1);
  assert.equal(all.counts.paid, 1);
  assert.equal(all.counts.admin, 1);
  assert.equal(all.totalPages, 2);
  assert.equal(all.users.length, 2);
  assert.equal(all.users[0].uid, 'u-paid', 'most recently active account must come first');

  const page2 = await loadUsersList(db, firebaseAuth, { filter: 'all', limit: 2, page: 2 });
  assert.equal(page2.page, 2);
  assert.equal(page2.users.length, 1);
  assert.equal(page2.users[0].uid, 'u-anon');

  const byEmail = await loadUsersList(db, firebaseAuth, { filter: 'verified', sort: 'email', order: 'asc' });
  assert.deepEqual(byEmail.users.map(u => u.email), ['alpha@tuviai.net', 'buyer@tuviai.net']);

  const adminOnly = await loadUsersList(db, firebaseAuth, { filter: 'admin' });
  assert.equal(adminOnly.users.length, 1);
  assert.equal(adminOnly.users[0].uid, 'u-adm');
});
