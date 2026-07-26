'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const { makeRouter } = require('./tuviProfiles');

// ── In-memory Firestore double supporting nested collections + listing ───────
// (same richer pattern as promoService.test.js — needed here because
// GET /profiles lists an entire subcollection, not just one doc.)

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath, filters = []) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      where(field, op, val) { return makeColRef(colPath, [...filters, { field, op, val }]); },
      async get() {
        const prefix = colPath + '/';
        const docs = [];
        for (const [k, v] of store) {
          if (!k.startsWith(prefix)) continue;
          if (k.slice(prefix.length).includes('/')) continue; // direct children only
          let ok = true;
          for (const f of filters) {
            if (f.op === '==' && v[f.field] !== f.val) { ok = false; break; }
          }
          if (ok) docs.push({ id: k.slice(prefix.length), data: () => ({ ...v }) });
        }
        return { docs };
      },
    };
  }

  function makeDocRef(path) {
    return {
      _path: path,
      collection: (sub) => makeColRef(`${path}/${sub}`),
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
      set: async (data, opts) => {
        const base = (opts && opts.merge) ? (store.get(path) || {}) : {};
        store.set(path, { ...base, ...data });
      },
      update: async (data) => {
        store.set(path, { ...(store.get(path) || {}), ...data });
      },
    };
  }

  return {
    collection: (col) => makeColRef(col),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get:    async (ref) => ref.get(),
        set:    (ref, data, opts) => { writes.push({ type: 'set', ref, data, opts }); },
        update: (ref, data)       => { writes.push({ type: 'update', ref, data }); },
      };
      const result = await fn(tx);
      for (const w of writes) {
        if (w.type === 'set') await w.ref.set(w.data, w.opts);
        else                  await w.ref.update(w.data);
      }
      return result;
    },
    _get:   (key) => store.get(key),
    _store: store,
  };
}

const UID = 'test_uid';
const SUB_PATH = `users/${UID}/subscriptions/tuvi`;

function seedActiveSub(db, overrides = {}) {
  db._store.set(SUB_PATH, {
    status: 'active',
    periodNumber: 1,
    usageThisPeriod: 0,
    quotaLimit: 4,
    currentPeriodEnd: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
    ...overrides,
  });
}

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID };
  next();
};

function makeTestApp(db) {
  const app = express();
  app.use(express.json());
  const router = makeRouter({ db, opts: { sessionAuth: stubSessionAuth } });
  app.use('/api', router);
  return app;
}

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const close = () => new Promise(r => server.close(r));
      function req(method, path, body) {
        return new Promise((res, rej) => {
          const options = { hostname: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json' } };
          const r = http.request(options, (resp) => {
            let raw = '';
            resp.on('data', c => (raw += c));
            resp.on('end', () => res({ status: resp.statusCode, body: JSON.parse(raw || '{}') }));
          });
          r.on('error', rej);
          if (body) r.write(JSON.stringify(body));
          r.end();
        });
      }
      resolve({ req, close });
    });
  });
}

// ── POST /users/:userId/profiles ──────────────────────────────────────────

test('POST /profiles: no subscription → 403 SUBSCRIPTION_REQUIRED, nothing written', async () => {
  const db = makeMemoryDb();
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', `/api/users/${UID}/profiles`, { birthday: '1990-01-01' });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'SUBSCRIPTION_REQUIRED');
  await close();
});

test('POST /profiles: active subscription with quota → 200, profile + entitlement written, usage incremented', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', `/api/users/${UID}/profiles`, { birthday: '1990-01-01', gender: 'male' });

  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.ok(typeof r.body.profileId === 'string' && r.body.profileId.length > 0);

  const profile = db._get(`users/${UID}/profiles/${r.body.profileId}`);
  assert.ok(profile, 'profile doc must be written');
  assert.equal(profile.birthday, '1990-01-01');
  assert.equal(profile.gender, 'male');

  const ent = db._get(`users/${UID}/entitlements/subscription-tuvi-${r.body.profileId}--0`);
  assert.ok(ent, 'entitlement must be written for the new profile');
  assert.equal(ent.capability, 'tuvi.questions.full');
  assert.equal(ent.scopeType, 'profile');
  assert.equal(ent.scopeId, r.body.profileId);
  assert.equal(ent.status, 'active');

  assert.equal(db._get(SUB_PATH).usageThisPeriod, 1);
  await close();
});

test('POST /profiles: quota exhausted (4/4) → 403 QUOTA_EXCEEDED, no profile written', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { usageThisPeriod: 4, quotaLimit: 4 });
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', `/api/users/${UID}/profiles`, { birthday: '1990-01-01' });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'QUOTA_EXCEEDED');
  let profileCount = 0;
  for (const k of db._store.keys()) if (k.startsWith(`users/${UID}/profiles/`)) profileCount++;
  assert.equal(profileCount, 0);
  await close();
});

test('POST /profiles: 4 sequential creations succeed, 5th is blocked (limit=4)', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  for (let i = 1; i <= 4; i++) {
    const r = await req('POST', `/api/users/${UID}/profiles`, { birthday: `199${i}-01-01` });
    assert.equal(r.status, 200, `profile ${i} should be created`);
  }
  const r5 = await req('POST', `/api/users/${UID}/profiles`, { birthday: '1999-01-01' });
  assert.equal(r5.status, 403);
  assert.equal(r5.body.error, 'QUOTA_EXCEEDED');
  await close();
});

test('POST /profiles: uid mismatch → 403 FORBIDDEN', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', `/api/users/someone_else/profiles`, { birthday: '1990-01-01' });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'FORBIDDEN');
  await close();
});

// ── GET /users/:userId/profiles ────────────────────────────────────────────

test('GET /profiles: lists both legacy current and additional profiles with safe automatic names', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/profiles/current`, { birthday: '1980-01-01' }); // legacy singular profile
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  const created = await req('POST', `/api/users/${UID}/profiles`, { birthday: '1995-05-05' });
  assert.equal(created.status, 200);
  db._store.get(`users/${UID}/profiles/${created.body.profileId}`).readingBundle = { status:'done', answers:{ q_overview:'paid secret' } };

  const list = await req('GET', `/api/users/${UID}/profiles`);
  assert.equal(list.status, 200);
  assert.equal(list.body.profiles.length, 2);
  assert.equal(list.body.profiles[0].profileId, 'current');
  assert.equal(list.body.profiles[0].displayName, 'Nam-Tuổi Thân 1/1/1980');
  const additional = list.body.profiles.find(profile => profile.profileId === created.body.profileId);
  assert.equal(additional.birthday, '1995-05-05');
  assert.equal(additional.displayName, 'Nam-Tuổi Hợi 5/5/1995');
  assert.equal(additional.readingBundle, undefined, 'paid full bundle must never leak through profile listing');
  await close();
});

test('GET /profiles: uid mismatch → 403 FORBIDDEN', async () => {
  const db = makeMemoryDb();
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('GET', `/api/users/someone_else/profiles`);

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'FORBIDDEN');
  await close();
});
