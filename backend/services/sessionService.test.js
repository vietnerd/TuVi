'use strict';

const { test }  = require('node:test');
const assert    = require('node:assert/strict');
const crypto    = require('node:crypto');

const {
  DEBOUNCE_MS,
  makeRawToken,
  makeSessionId,
  hashIp,
  createSession,
  getSession,
  revokeSession,
  rotateSession,
  touchSession,
  revokeAllSessions,
} = require('./sessionService');

// ── In-memory Firestore double ────────────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function makeDocRef(path) {
    return {
      _path: path,
      get: async () => {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          data:   () => (data !== undefined ? { ...data } : undefined),
        };
      },
      set:    async (data)       => { store.set(path, { ...data }); },
      update: async (data) => {
        const existing = store.get(path);
        if (existing === undefined) {
          throw Object.assign(new Error('Document not found'), { code: 'not-found' });
        }
        store.set(path, { ...existing, ...data });
      },
    };
  }

  function makeQuery(colName, filterList) {
    const prefix = colName + '/';
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filterList, { field, op, value }]);
      },
      async get() {
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (!k.startsWith(prefix)) continue;
          const pass = filterList.every(({ field, op, value }) => {
            if (op === '==') return v[field] === value;
            return true;
          });
          if (pass) {
            docs.push({ id: k.slice(prefix.length), ref: makeDocRef(k), data: () => ({ ...v }) });
          }
        }
        return { docs };
      },
    };
  }

  function makeColRef(colName) {
    return {
      doc:   (id) => makeDocRef(colName + '/' + id),
      where: (field, op, value) => makeQuery(colName, [{ field, op, value }]),
      get:   () => makeQuery(colName, []).get(),
    };
  }

  return {
    collection: makeColRef,
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get:    async (ref) => ref.get(),
        set:    (ref, data, o) => { writes.push({ type: 'set', ref, data, o }); },
        update: (ref, data)    => { writes.push({ type: 'update', ref, data }); },
      };
      const result = await fn(tx);
      for (const w of writes) {
        if (w.type === 'set') await w.ref.set(w.data);
        else                  await w.ref.update(w.data);
      }
      return result;
    },
    batch: () => {
      const ops = [];
      const b = {
        update: (ref, data) => { ops.push({ type: 'update', ref, data }); return b; },
        set:    (ref, data) => { ops.push({ type: 'set',    ref, data }); return b; },
        commit: async () => {
          for (const op of ops) {
            if (op.type === 'set') await op.ref.set(op.data);
            else                   await op.ref.update(op.data);
          }
        },
      };
      return b;
    },
    _store: store,
  };
}

// ── Fixture constants ─────────────────────────────────────────────────────────

const NOW         = new Date('2026-06-20T12:00:00Z');
const S_KEY       = 'test-session-key';
const A_KEY       = 'test-audit-key';
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const OPTS        = { sessionHashKey: S_KEY, auditHmacKey: A_KEY, sessionLifetimeMs: LIFETIME_MS };

const BASE_CLAIMS = {
  firebase_uid: 'firebase-uid-A',
  app_user_id:  'app-user-uuid-1',
  ip:           '1.2.3.4',
  userAgent:    'Mozilla/5.0 Test',
  now:          NOW,
};

function makeFullDoc(sessionId, overrides = {}) {
  return {
    session_id:     sessionId,
    app_user_id:    'app-user-uuid-1',
    firebase_uid:   'firebase-uid-A',
    created_at:     NOW,
    expires_at:     new Date(NOW.getTime() + LIFETIME_MS),
    last_active_at: NOW,
    rotated_from:   null,
    rotated_to:     null,
    revoked:        false,
    revoked_at:     null,
    revoke_reason:  null,
    ip_hmac:        null,
    user_agent:     null,
    ...overrides,
  };
}

// ── Group 1: Pure helpers (6 tests) ──────────────────────────────────────────

test('makeSessionId: same rawToken and key produce same session_id', () => {
  const id1 = makeSessionId('token-abc', { sessionHashKey: S_KEY });
  const id2 = makeSessionId('token-abc', { sessionHashKey: S_KEY });
  assert.equal(id1, id2);
});

test('makeSessionId: different tokens produce different session_ids', () => {
  const id1 = makeSessionId('token-abc', { sessionHashKey: S_KEY });
  const id2 = makeSessionId('token-xyz', { sessionHashKey: S_KEY });
  assert.notEqual(id1, id2);
});

test('makeSessionId: result is 64-char lowercase hex', () => {
  const id = makeSessionId('token-abc', { sessionHashKey: S_KEY });
  assert.match(id, /^[0-9a-f]{64}$/);
});

test('makeSessionId: HMAC result differs from plain SHA-256 of same token', () => {
  const hmacId = makeSessionId('token-abc', { sessionHashKey: S_KEY });
  const sha256 = crypto.createHash('sha256').update('token-abc', 'utf8').digest('hex');
  assert.notEqual(hmacId, sha256);
});

test('makeRawToken: returns string of exactly 43 characters', () => {
  const token = makeRawToken();
  assert.equal(typeof token, 'string');
  assert.equal(token.length, 43);
});

test('makeRawToken: successive calls return different values', () => {
  const t1 = makeRawToken();
  const t2 = makeRawToken();
  assert.notEqual(t1, t2);
});

// ── Group 2: createSession (7 tests) ─────────────────────────────────────────

test('createSession: returns rawToken and sessionId', async () => {
  const db = makeMemoryDb();
  const { rawToken, sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  assert.equal(typeof rawToken,   'string');
  assert.ok(rawToken.length > 0);
  assert.equal(typeof sessionId,  'string');
  assert.ok(sessionId.length > 0);
});

test('createSession: session_id in Firestore equals makeSessionId(rawToken)', async () => {
  const db = makeMemoryDb();
  const { rawToken, sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const expected = makeSessionId(rawToken, OPTS);
  assert.equal(sessionId, expected);
  const stored = db._store.get('sessions/' + sessionId);
  assert.equal(stored.session_id, expected);
});

test('createSession: raw token not stored in any Firestore field', async () => {
  const db = makeMemoryDb();
  const { rawToken, sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const doc = db._store.get('sessions/' + sessionId);
  const strValues = Object.values(doc).map(v => String(v));
  assert.ok(!strValues.includes(rawToken), 'raw token must not appear in any stored field');
});

test('createSession: doc has all required schema fields with correct values', async () => {
  const db = makeMemoryDb();
  const { sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const doc = db._store.get('sessions/' + sessionId);
  assert.equal(doc.app_user_id,    BASE_CLAIMS.app_user_id);
  assert.equal(doc.firebase_uid,   BASE_CLAIMS.firebase_uid);
  assert.deepEqual(doc.created_at, NOW);
  assert.deepEqual(doc.last_active_at, NOW);
  assert.equal(doc.revoked,        false);
  assert.equal(doc.rotated_from,   null);
  assert.equal(doc.rotated_to,     null);
  assert.equal(doc.revoked_at,     null);
  assert.equal(doc.revoke_reason,  null);
  assert.equal(doc.user_agent,     BASE_CLAIMS.userAgent);
});

test('createSession: expires_at equals now + sessionLifetimeMs', async () => {
  const db = makeMemoryDb();
  const { sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const doc = db._store.get('sessions/' + sessionId);
  assert.equal(doc.expires_at.getTime(), NOW.getTime() + LIFETIME_MS);
});

test('createSession: ip_hmac is HMAC of ip — not the raw ip string', async () => {
  const db = makeMemoryDb();
  const { sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const doc = db._store.get('sessions/' + sessionId);
  const expected = hashIp(BASE_CLAIMS.ip, OPTS);
  assert.equal(doc.ip_hmac, expected);
  assert.notEqual(doc.ip_hmac, BASE_CLAIMS.ip);
});

test('createSession: rawToken is not a JWT', async () => {
  const db = makeMemoryDb();
  const { rawToken } = await createSession(db, BASE_CLAIMS, OPTS);
  assert.notEqual(rawToken.split('.').length, 3);
});

// ── Group 3: getSession (5 tests) ────────────────────────────────────────────

test('getSession: returns session data for valid non-expired non-revoked session', async () => {
  const db = makeMemoryDb();
  const { rawToken, sessionId } = await createSession(db, BASE_CLAIMS, OPTS);
  const data = await getSession(db, rawToken, NOW, OPTS);
  assert.equal(data.session_id, sessionId);
  assert.equal(data.revoked,    false);
});

test('getSession: INVALID_SESSION when session not found', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => getSession(db, 'nonexistent-token', NOW, OPTS),
    (err) => { assert.equal(err.code, 'INVALID_SESSION'); return true; },
  );
});

test('getSession: SESSION_REVOKED when doc.revoked is true', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'revoked-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, { revoked: true }));
  await assert.rejects(
    () => getSession(db, rawToken, NOW, OPTS),
    (err) => { assert.equal(err.code, 'SESSION_REVOKED'); return true; },
  );
});

test('getSession: SESSION_EXPIRED when expires_at <= now', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'expired-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, { expires_at: NOW }));
  await assert.rejects(
    () => getSession(db, rawToken, NOW, OPTS),
    (err) => { assert.equal(err.code, 'SESSION_EXPIRED'); return true; },
  );
});

test('getSession: uses injected now — boundary: one millisecond before expiry succeeds', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'boundary-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, { expires_at: NOW }));
  const oneBeforeExpiry = new Date(NOW.getTime() - 1);
  const data = await getSession(db, rawToken, oneBeforeExpiry, OPTS);
  assert.equal(data.session_id, sessionId);
});

// ── Group 4: revokeSession (5 tests) ─────────────────────────────────────────

test('revokeSession: sets revoked=true with correct reason and revoked_at', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'active-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId));
  await revokeSession(db, rawToken, { ...OPTS, reason: 'logout', now: NOW });
  const doc = db._store.get('sessions/' + sessionId);
  assert.equal(doc.revoked,        true);
  assert.equal(doc.revoke_reason,  'logout');
  assert.deepEqual(doc.revoked_at, NOW);
});

test('revokeSession: idempotent — second call does not throw', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'already-revoked-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, {
    revoked: true, revoked_at: NOW, revoke_reason: 'logout',
  }));
  await assert.doesNotReject(
    () => revokeSession(db, rawToken, { ...OPTS, reason: 'logout', now: NOW }),
  );
  const doc = db._store.get('sessions/' + sessionId);
  assert.equal(doc.revoked, true);
});

test('revokeSession: does not overwrite unrelated fields', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'some-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  const expiresAt = new Date(NOW.getTime() + LIFETIME_MS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, {
    app_user_id: 'user-X', firebase_uid: 'uid-X', expires_at: expiresAt,
  }));
  await revokeSession(db, rawToken, { ...OPTS, reason: 'logout', now: NOW });
  const doc = db._store.get('sessions/' + sessionId);
  assert.equal(doc.app_user_id,          'user-X');
  assert.equal(doc.firebase_uid,         'uid-X');
  assert.equal(doc.expires_at.getTime(), expiresAt.getTime());
});

test('revokeSession: NOT_FOUND does not throw — treats absent doc as idempotent success', async () => {
  const db = makeMemoryDb();  // empty store — doc does not exist
  await assert.doesNotReject(
    () => revokeSession(db, 'nonexistent-token', { ...OPTS, reason: 'logout', now: NOW }),
  );
});

test('revokeSession: non-NOT_FOUND error from update() propagates', async () => {
  const permErr = Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
  const db = { collection: () => ({ doc: () => ({ update: async () => { throw permErr; } }) }) };
  await assert.rejects(
    () => revokeSession(db, 'some-token', { ...OPTS, reason: 'logout', now: NOW }),
    (err) => { assert.equal(err.code, 'permission-denied'); return true; },
  );
});

// ── Group 5: rotateSession (9 tests) ─────────────────────────────────────────

const ROTATE_CLAIMS = { ip: '5.6.7.8', userAgent: 'RotateAgent/1.0', now: NOW };
const OLD_RAW_TOKEN = 'old-raw-token-rotate';

function seedOldSession(db, overrides = {}) {
  const oldSessionId = makeSessionId(OLD_RAW_TOKEN, OPTS);
  db._store.set('sessions/' + oldSessionId, makeFullDoc(oldSessionId, {
    app_user_id: 'app-user-uuid-1', firebase_uid: 'firebase-uid-A', ...overrides,
  }));
  return oldSessionId;
}

test('rotateSession: returns new rawToken and sessionId, different from old', async () => {
  const db = makeMemoryDb();
  const oldSessionId = seedOldSession(db);
  const { rawToken: newRawToken, sessionId: newSessionId } = await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  assert.notEqual(newRawToken,  OLD_RAW_TOKEN);
  assert.notEqual(newSessionId, oldSessionId);
});

test('rotateSession: old session is marked revoked with reason=rotation', async () => {
  const db = makeMemoryDb();
  const oldSessionId = seedOldSession(db);
  const { sessionId: newSessionId } = await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  const oldDoc = db._store.get('sessions/' + oldSessionId);
  assert.equal(oldDoc.revoked,         true);
  assert.equal(oldDoc.revoke_reason,   'rotation');
  assert.equal(oldDoc.rotated_to,      newSessionId);
  assert.deepEqual(oldDoc.revoked_at,  NOW);
});

test('rotateSession: new session exists in store with correct fields', async () => {
  const db = makeMemoryDb();
  const oldSessionId = seedOldSession(db);
  const { sessionId: newSessionId } = await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  const newDoc = db._store.get('sessions/' + newSessionId);
  assert.ok(newDoc, 'new session doc must exist');
  assert.equal(newDoc.revoked,           false);
  assert.equal(newDoc.revoked_at,        null);
  assert.equal(newDoc.revoke_reason,     null);
  assert.equal(newDoc.rotated_from,      oldSessionId);
  assert.equal(newDoc.rotated_to,        null);
  assert.deepEqual(newDoc.created_at,    NOW);
  assert.deepEqual(newDoc.last_active_at, NOW);
  assert.equal(newDoc.user_agent,        ROTATE_CLAIMS.userAgent);
});

test('rotateSession: new session inherits app_user_id and firebase_uid from old', async () => {
  const db = makeMemoryDb();
  seedOldSession(db);
  const { sessionId: newSessionId } = await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  const newDoc = db._store.get('sessions/' + newSessionId);
  assert.equal(newDoc.app_user_id,  'app-user-uuid-1');
  assert.equal(newDoc.firebase_uid, 'firebase-uid-A');
});

test('rotateSession: new session expires_at equals now + sessionLifetimeMs', async () => {
  const db = makeMemoryDb();
  seedOldSession(db);
  const { sessionId: newSessionId } = await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  const newDoc = db._store.get('sessions/' + newSessionId);
  assert.equal(newDoc.expires_at.getTime(), NOW.getTime() + LIFETIME_MS);
});

test('rotateSession: store has exactly 2 session docs after rotation', async () => {
  const db = makeMemoryDb();
  seedOldSession(db);
  await rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS);
  const sessionKeys = [...db._store.keys()].filter(k => k.startsWith('sessions/'));
  assert.equal(sessionKeys.length, 2);
});

test('rotateSession: SESSION_REVOKED (no write) when old session already revoked', async () => {
  const db = makeMemoryDb();
  seedOldSession(db, { revoked: true });
  const sizeBefore = db._store.size;
  await assert.rejects(
    () => rotateSession(db, OLD_RAW_TOKEN, ROTATE_CLAIMS, OPTS),
    (err) => { assert.equal(err.code, 'SESSION_REVOKED'); return true; },
  );
  assert.equal(db._store.size, sizeBefore, 'no new doc written on guard throw');
});

test('rotateSession: SESSION_EXPIRED (no write) when old session expired', async () => {
  const db = makeMemoryDb();
  seedOldSession(db, { expires_at: NOW });
  const sizeBefore = db._store.size;
  await assert.rejects(
    () => rotateSession(db, OLD_RAW_TOKEN, { ...ROTATE_CLAIMS, now: NOW }, OPTS),
    (err) => { assert.equal(err.code, 'SESSION_EXPIRED'); return true; },
  );
  assert.equal(db._store.size, sizeBefore, 'no new doc written on guard throw');
});

test('rotateSession: transaction callback reuses pre-generated newRawToken and newSessionId on Firestore retry', async () => {
  const db = makeMemoryDb();
  const retryOldToken    = 'retry-old-raw-token';
  const retryOldId       = makeSessionId(retryOldToken, OPTS);
  db._store.set('sessions/' + retryOldId, makeFullDoc(retryOldId));

  const run1NewIds = [];
  const run2NewIds = [];

  db.runTransaction = async (fn) => {
    // First callback — discard writes, simulating Firestore retry
    await fn({
      get:    async (ref) => ref.get(),
      set:    (ref, data) => {
        if (ref._path !== 'sessions/' + retryOldId) run1NewIds.push(data.session_id);
      },
      update: () => {},
    });

    // Second callback — commit writes
    const writes = [];
    const result = await fn({
      get:    async (ref) => ref.get(),
      set:    (ref, data) => {
        if (ref._path !== 'sessions/' + retryOldId) run2NewIds.push(data.session_id);
        writes.push({ type: 'set', ref, data });
      },
      update: (ref, data) => { writes.push({ type: 'update', ref, data }); },
    });
    for (const w of writes) {
      if (w.type === 'set') await w.ref.set(w.data);
      else                  await w.ref.update(w.data);
    }
    return result;
  };

  let callCount = 0;
  const generateRawToken = () => { callCount++; return 'retry-new-raw-token'; };

  const result = await rotateSession(db, retryOldToken, ROTATE_CLAIMS, { ...OPTS, generateRawToken });

  assert.equal(callCount, 1, 'generateRawToken called exactly once before runTransaction');
  assert.ok(run1NewIds[0],                             'first callback staged a new session_id');
  assert.equal(run1NewIds[0], run2NewIds[0],           'both callbacks used the same newSessionId');
  assert.equal(result.rawToken, 'retry-new-raw-token', 'returned rawToken equals factory output');
  const sessionKeys = [...db._store.keys()].filter(k => k.startsWith('sessions/'));
  assert.equal(sessionKeys.length, 2, 'store has exactly 2 session docs');
});

// ── Group 6: touchSession (3 tests) ──────────────────────────────────────────

test('touchSession: returns true and updates last_active_at when stale', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'stale-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  const staleTime = new Date(NOW.getTime() - (DEBOUNCE_MS + 1));
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, { last_active_at: staleTime }));
  const result = await touchSession(db, rawToken, NOW, OPTS);
  assert.equal(result, true);
  const doc = db._store.get('sessions/' + sessionId);
  assert.deepEqual(doc.last_active_at, NOW);
});

test('touchSession: returns false and does NOT write when within debounce threshold', async () => {
  const db = makeMemoryDb();
  const rawToken  = 'fresh-raw-token';
  const sessionId = makeSessionId(rawToken, OPTS);
  db._store.set('sessions/' + sessionId, makeFullDoc(sessionId, { last_active_at: NOW }));
  const result = await touchSession(db, rawToken, NOW, OPTS);
  assert.equal(result, false);
  const doc = db._store.get('sessions/' + sessionId);
  assert.deepEqual(doc.last_active_at, NOW);  // field unchanged
});

test('touchSession: returns false when session doc not found', async () => {
  const db = makeMemoryDb();
  const result = await touchSession(db, 'nonexistent-token', NOW, OPTS);
  assert.equal(result, false);
});

// ── Group 7: revokeAllSessions (5 tests) ─────────────────────────────────────

function seedSessions(db, userId, count, overrides = {}) {
  for (let i = 0; i < count; i++) {
    db._store.set(`sessions/s-${userId}-${i}`, {
      session_id:     `s-${userId}-${i}`,
      app_user_id:    userId,
      firebase_uid:   'firebase-uid-A',
      created_at:     NOW,
      expires_at:     new Date(NOW.getTime() + LIFETIME_MS),
      last_active_at: NOW,
      rotated_from:   null,
      rotated_to:     null,
      revoked:        false,
      revoked_at:     null,
      revoke_reason:  null,
      ip_hmac:        null,
      user_agent:     null,
      ...overrides,
    });
  }
}

test('revokeAllSessions: revokes all non-revoked sessions for app_user', async () => {
  const db = makeMemoryDb();
  seedSessions(db, 'user-A', 3);
  await revokeAllSessions(db, 'user-A', { reason: 'admin', now: NOW });
  for (let i = 0; i < 3; i++) {
    const doc = db._store.get(`sessions/s-user-A-${i}`);
    assert.equal(doc.revoked,        true);
    assert.equal(doc.revoke_reason,  'admin');
    assert.deepEqual(doc.revoked_at, NOW);
  }
});

test('revokeAllSessions: returns correct revokedCount', async () => {
  const db = makeMemoryDb();
  seedSessions(db, 'user-A', 3);
  const { revokedCount } = await revokeAllSessions(db, 'user-A', { reason: 'admin', now: NOW });
  assert.equal(revokedCount, 3);
});

test('revokeAllSessions: does not touch sessions of other app_users', async () => {
  const db = makeMemoryDb();
  seedSessions(db, 'user-A', 2);
  seedSessions(db, 'user-B', 1);
  await revokeAllSessions(db, 'user-A', { reason: 'admin', now: NOW });
  const docB = db._store.get('sessions/s-user-B-0');
  assert.equal(docB.revoked, false, 'user-B session must be untouched');
});

test('revokeAllSessions: already-revoked sessions excluded from result count', async () => {
  const db = makeMemoryDb();
  // 2 active sessions
  db._store.set('sessions/active-0', {
    app_user_id: 'user-A', revoked: false, revoked_at: null, revoke_reason: null,
  });
  db._store.set('sessions/active-1', {
    app_user_id: 'user-A', revoked: false, revoked_at: null, revoke_reason: null,
  });
  // 1 pre-revoked session
  db._store.set('sessions/pre-revoked', {
    app_user_id: 'user-A', revoked: true, revoked_at: NOW, revoke_reason: 'logout',
  });
  const { revokedCount } = await revokeAllSessions(db, 'user-A', { reason: 'admin', now: NOW });
  assert.equal(revokedCount, 2, 'only non-revoked sessions counted');
  const preRevoked = db._store.get('sessions/pre-revoked');
  assert.equal(preRevoked.revoke_reason, 'logout', 'pre-revoked reason unchanged');
});

test('revokeAllSessions: batch.commit() failure propagates', async () => {
  const db = makeMemoryDb();
  db._store.set('sessions/to-revoke', {
    app_user_id: 'user-A', revoked: false, revoked_at: null, revoke_reason: null,
  });
  const commitError = new Error('firestore-commit-failed');
  db.batch = () => ({
    update: () => {},
    commit: async () => { throw commitError; },
  });
  await assert.rejects(
    () => revokeAllSessions(db, 'user-A', { reason: 'admin', now: NOW }),
    (err) => { assert.strictEqual(err, commitError); return true; },
  );
});

// ── Group 8: Input validation (6 tests) ──────────────────────────────────────

test('input validation: KEY_REUSE when sessionHashKey equals auditHmacKey', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => createSession(db, BASE_CLAIMS, { ...OPTS, sessionHashKey: 'same-key', auditHmacKey: 'same-key' }),
    (err) => { assert.equal(err.code, 'KEY_REUSE'); return true; },
  );
});

test('input validation: MISSING_SESSION_HASH_KEY when sessionHashKey absent', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => getSession(db, 'some-token', NOW, { auditHmacKey: A_KEY }),
    (err) => { assert.equal(err.code, 'MISSING_SESSION_HASH_KEY'); return true; },
  );
});

test('input validation: INVALID_RAW_TOKEN on empty string rawCookie', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => getSession(db, '', NOW, OPTS),
    (err) => { assert.equal(err.code, 'INVALID_RAW_TOKEN'); return true; },
  );
});

test('input validation: INVALID_SESSION_LIFETIME when sessionLifetimeMs is 0', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => createSession(db, BASE_CLAIMS, { ...OPTS, sessionLifetimeMs: 0 }),
    (err) => { assert.equal(err.code, 'INVALID_SESSION_LIFETIME'); return true; },
  );
});

test('input validation: INVALID_SESSION_LIFETIME when sessionLifetimeMs is negative', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => createSession(db, BASE_CLAIMS, { ...OPTS, sessionLifetimeMs: -1 }),
    (err) => { assert.equal(err.code, 'INVALID_SESSION_LIFETIME'); return true; },
  );
});

test('input validation: INVALID_REVOKE_REASON when reason not in allowed set', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => revokeSession(db, 'some-token', { ...OPTS, reason: 'unknown-reason', now: NOW }),
    (err) => { assert.equal(err.code, 'INVALID_REVOKE_REASON'); return true; },
  );
});
