'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const crypto     = require('node:crypto');
const { makeIdentityId, provisionIdentity, getIdentityByUid } = require('./authIdentityService');

// ── In-memory Firestore double ────────────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath, filters = []) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      where(field, op, val) {
        return makeColRef(colPath, [...filters, { field, op, val }]);
      },
      async get() {
        const prefix = colPath + '/';
        const docs   = [];
        for (const [k, v] of store) {
          if (!k.startsWith(prefix)) continue;
          if (k.slice(prefix.length).includes('/')) continue;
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
        set:    (ref, data, opts) => { writes.push({ type: 'set',    ref, data, opts }); },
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

// ── Fixtures ──────────────────────────────────────────────────────────────────

const NOW = new Date('2026-06-20T12:00:00Z');

const CLAIMS_GOOGLE = {
  uid:            'firebase-uid-A',
  email:          'user@gmail.com',
  email_verified: true,
  name:           'Nguyen Van A',
  picture:        'https://lh3.googleusercontent.com/photo.jpg',
};

const CLAIMS_APPLE_RELAY = {
  uid:            'firebase-uid-B',
  email:          'abc123@privaterelay.appleid.com',
  email_verified: true,
  name:           undefined,
  picture:        undefined,
};

const CLAIMS_EMAIL_LINK = {
  uid:            'firebase-uid-C',
  email:          'user@example.com',
  email_verified: true,
  name:           undefined,
  picture:        undefined,
};

const CLAIMS_UNVERIFIED = {
  uid:            'firebase-uid-D',
  email:          'hidden@example.com',
  email_verified: false,
  name:           undefined,
  picture:        undefined,
};

// ── Group 1: makeIdentityId ───────────────────────────────────────────────────

test('makeIdentityId: same uid produces same id', () => {
  assert.equal(makeIdentityId('firebase-uid-A'), makeIdentityId('firebase-uid-A'));
});

test('makeIdentityId: different uids produce different ids', () => {
  assert.notEqual(makeIdentityId('firebase-uid-A'), makeIdentityId('firebase-uid-B'));
});

test('makeIdentityId: result is 64-char lowercase hex', () => {
  assert.match(makeIdentityId('firebase-uid-A'), /^[0-9a-f]{64}$/);
});

test('makeIdentityId: prefixes uid with "firebase:" before hashing', () => {
  const withPrefix = makeIdentityId('uid-A');
  const naivePlain = crypto.createHash('sha256').update('uid-A', 'utf8').digest('hex');
  assert.notEqual(withPrefix, naivePlain);
});

// ── Group 2: provisionIdentity — first login ──────────────────────────────────

test('provisionIdentity: first login returns is_new=true', async () => {
  const db     = makeMemoryDb();
  const result = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(result.is_new, true);
});

test('provisionIdentity: first login returns a uuid as app_user_id', async () => {
  const db     = makeMemoryDb();
  const result = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.match(result.app_user_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('provisionIdentity: creates app_users doc with correct fields', async () => {
  const db     = makeMemoryDb();
  const result = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const doc    = db._store.get(`app_users/${result.app_user_id}`);

  assert.ok(doc);
  assert.equal(doc.app_user_id,    result.app_user_id);
  assert.equal(doc.display_name,   CLAIMS_GOOGLE.name);
  assert.equal(doc.avatar_url,     CLAIMS_GOOGLE.picture);
  assert.equal(doc.locale,         null);
  assert.equal(doc.timezone,       null);
  assert.equal(doc.account_status, 'active');
  assert.deepEqual(doc.created_at, NOW);
  assert.deepEqual(doc.updated_at, NOW);
});

test('provisionIdentity: creates auth_identities doc with correct fields', async () => {
  const db         = makeMemoryDb();
  const result     = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);

  assert.ok(doc);
  assert.equal(doc.identity_id,      identityId);
  assert.equal(doc.provider,         'firebase');
  assert.equal(doc.provider_subject, CLAIMS_GOOGLE.uid);
  assert.equal(doc.app_user_id,      result.app_user_id);
  assert.equal(doc.provider_email,   CLAIMS_GOOGLE.email);
  assert.equal(doc.email_verified,   CLAIMS_GOOGLE.email_verified);
  assert.equal(doc.display_name,     CLAIMS_GOOGLE.name);
  assert.equal(doc.avatar_url,       CLAIMS_GOOGLE.picture);
  assert.deepEqual(doc.created_at,   NOW);
  assert.deepEqual(doc.updated_at,   NOW);
});

test('provisionIdentity: identity_id in doc matches makeIdentityId(uid)', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.identity_id, makeIdentityId(CLAIMS_GOOGLE.uid));
});

test('provisionIdentity: provider_subject is the Firebase uid, not the hash', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.provider_subject, 'firebase-uid-A');
  assert.notEqual(doc.provider_subject, identityId);
});

test('provisionIdentity: creates exactly 2 documents (app_user + identity)', async () => {
  const db = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(db._store.size, 2);
});

test('provisionIdentity: display_name null when tokenClaims.name absent (email-link)', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_EMAIL_LINK, NOW);
  const identityId = makeIdentityId(CLAIMS_EMAIL_LINK.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.display_name, null);
});

test('provisionIdentity: avatar_url null when tokenClaims.picture absent', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_EMAIL_LINK, NOW);
  const identityId = makeIdentityId(CLAIMS_EMAIL_LINK.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.avatar_url, null);
});

// ── Group 3: provisionIdentity — returning user ───────────────────────────────

test('provisionIdentity: second login returns is_new=false', async () => {
  const db      = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const result2 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(result2.is_new, false);
});

test('provisionIdentity: second login returns the same app_user_id', async () => {
  const db      = makeMemoryDb();
  const result1 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const result2 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(result1.app_user_id, result2.app_user_id);
});

test('provisionIdentity: second login does NOT create new app_user doc', async () => {
  const db = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(db._store.size, 2);
});

test('provisionIdentity: second login updates updated_at on identity', async () => {
  const db   = makeMemoryDb();
  const NOW2 = new Date('2026-06-21T00:00:00Z');
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW2);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.deepEqual(doc.updated_at, NOW2);
});

test('provisionIdentity: second login updates email_verified from new claims', async () => {
  const db          = makeMemoryDb();
  const claimsUnver = { ...CLAIMS_GOOGLE, email_verified: false };
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, claimsUnver, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.email_verified, false);
});

test('provisionIdentity: second login updates provider_email from new claims', async () => {
  const db            = makeMemoryDb();
  const updatedClaims = { ...CLAIMS_GOOGLE, email: 'updated@gmail.com' };
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, updatedClaims, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.provider_email, 'updated@gmail.com');
});

test('provisionIdentity: second login does NOT update provider_subject', async () => {
  const db = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.provider_subject, CLAIMS_GOOGLE.uid);
});

test('provisionIdentity: second login does NOT update display_name (snapshot preserved)', async () => {
  const db           = makeMemoryDb();
  const claimsNoName = { ...CLAIMS_GOOGLE, name: undefined };
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);   // display_name: 'Nguyen Van A'
  await provisionIdentity(db, claimsNoName, NOW);    // second login has no name
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.display_name, 'Nguyen Van A');
});

test('provisionIdentity: Google upgrade fills name/avatar on an existing anonymous identity and app user', async () => {
  const db = makeMemoryDb();
  const anonymousClaims = {
    uid: CLAIMS_GOOGLE.uid,
    email: undefined,
    email_verified: false,
    name: undefined,
    picture: undefined,
  };
  const first = await provisionIdentity(db, anonymousClaims, NOW);
  await provisionIdentity(db, CLAIMS_GOOGLE, new Date(NOW.getTime() + 1000));

  const identity = db._store.get(`auth_identities/${makeIdentityId(CLAIMS_GOOGLE.uid)}`);
  const appUser  = db._store.get(`app_users/${first.app_user_id}`);
  assert.equal(identity.display_name, 'Nguyen Van A');
  assert.equal(identity.avatar_url, CLAIMS_GOOGLE.picture);
  assert.equal(appUser.display_name, 'Nguyen Van A');
  assert.equal(appUser.avatar_url, CLAIMS_GOOGLE.picture);
});

test('provisionIdentity: second login does NOT modify app_user doc', async () => {
  const db      = makeMemoryDb();
  const result1 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const before  = { ...db._store.get(`app_users/${result1.app_user_id}`) };
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const after   = db._store.get(`app_users/${result1.app_user_id}`);
  assert.deepEqual(after, before);
});

// ── Group 4: sensitive-field handling ────────────────────────────────────────

test('provisionIdentity: Apple relay email stored verbatim', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_APPLE_RELAY, NOW);
  const identityId = makeIdentityId(CLAIMS_APPLE_RELAY.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.provider_email, 'abc123@privaterelay.appleid.com');
});

test('provisionIdentity: email_verified=false stored as-is', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_UNVERIFIED, NOW);
  const identityId = makeIdentityId(CLAIMS_UNVERIFIED.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  assert.equal(doc.email_verified, false);
});

test('provisionIdentity: identity_id is hash of "firebase:uid", not of uid alone', async () => {
  const db         = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  const doc        = db._store.get(`auth_identities/${identityId}`);
  const naiveHash  = crypto.createHash('sha256').update(CLAIMS_GOOGLE.uid, 'utf8').digest('hex');
  assert.equal(doc.identity_id, identityId);
  assert.notEqual(doc.identity_id, naiveHash);
});

// ── Group 5: idempotent/concurrent outcome ────────────────────────────────────

test('provisionIdentity: sequential calls for same uid produce one app_user and one identity', async () => {
  const db = makeMemoryDb();
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(db._store.size, 2);
});

test('provisionIdentity: sequential calls return identical app_user_id', async () => {
  const db      = makeMemoryDb();
  const result1 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  const result2 = await provisionIdentity(db, CLAIMS_GOOGLE, NOW);
  assert.equal(result1.app_user_id, result2.app_user_id);
});

test('provisionIdentity: UUID generated before runTransaction is reused on exists path', async () => {
  const db    = makeMemoryDb();
  let callCount = 0;
  const uuids   = ['uuid-first-call', 'uuid-second-call'];
  const generateId = () => uuids[callCount++];

  // First call: new user — uuid-first-call written to store
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW, { generateId });
  assert.equal(callCount, 1);

  // Second call: returning user — uuid-second-call generated pre-tx but never written
  await provisionIdentity(db, CLAIMS_GOOGLE, NOW, { generateId });
  assert.equal(callCount, 2);

  assert.ok(db._store.get('app_users/uuid-first-call'),     'first UUID was committed');
  assert.equal(db._store.get('app_users/uuid-second-call'), undefined, 'second UUID was not committed');
});

test('provisionIdentity: runTransaction failure propagates without partial state', async () => {
  const db = makeMemoryDb();
  db.runTransaction = async () => { throw new Error('simulated tx failure'); };

  await assert.rejects(
    () => provisionIdentity(db, CLAIMS_GOOGLE, NOW),
    { message: 'simulated tx failure' },
  );
  assert.equal(db._store.size, 0);
});

test('provisionIdentity: transaction callback reuses candidateId on Firestore retry', async () => {
  const db        = makeMemoryDb();
  const run1Staged = [];
  const run2Staged = [];

  // Simulate Firestore aborting the first callback attempt and retrying.
  // The candidateId is generated once before runTransaction (in a closure) and
  // must appear identically in both attempts. This does not verify Firestore's
  // own concurrency guarantee — only the application-logic closure invariant.
  db.runTransaction = async (fn) => {
    await fn({
      get:    async (ref) => ref.get(),
      set:    (ref, data) => { if (ref._path.startsWith('app_users/')) run1Staged.push(data.app_user_id); },
      update: () => {},
    });

    const writes = [];
    const result = await fn({
      get:    async (ref) => ref.get(),
      set:    (ref, data, opts) => {
        if (ref._path.startsWith('app_users/')) run2Staged.push(data.app_user_id);
        writes.push({ type: 'set', ref, data, opts });
      },
      update: (ref, data) => { writes.push({ type: 'update', ref, data }); },
    });
    for (const w of writes) {
      if (w.type === 'set') await w.ref.set(w.data, w.opts);
      else                  await w.ref.update(w.data);
    }
    return result;
  };

  let generateCallCount = 0;
  const generateId = () => { generateCallCount++; return 'retry-candidate-uuid'; };

  const result = await provisionIdentity(db, CLAIMS_GOOGLE, NOW, { generateId });

  assert.equal(generateCallCount,   1,                      'generateId called exactly once before runTransaction');
  assert.equal(run1Staged[0],       'retry-candidate-uuid', 'first callback attempt used candidateId');
  assert.equal(run2Staged[0],       'retry-candidate-uuid', 'second callback attempt used same candidateId');
  assert.equal(db._store.size,      2);
  assert.equal(result.app_user_id,  'retry-candidate-uuid');
  assert.ok(db._store.get('app_users/retry-candidate-uuid'));
});

// ── Group 5 (cont.): fail-closed invariant checks ────────────────────────────

test('provisionIdentity: IDENTITY_INVARIANT_VIOLATION when provider field is wrong', async () => {
  const db         = makeMemoryDb();
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  db._store.set(`auth_identities/${identityId}`, {
    provider:         'google',           // wrong — must be 'firebase'
    provider_subject: CLAIMS_GOOGLE.uid,
    app_user_id:      'some-uuid',
  });
  await assert.rejects(
    () => provisionIdentity(db, CLAIMS_GOOGLE, NOW),
    { code: 'IDENTITY_INVARIANT_VIOLATION' },
  );
});

test('provisionIdentity: IDENTITY_INVARIANT_VIOLATION when provider_subject field is wrong', async () => {
  const db         = makeMemoryDb();
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  db._store.set(`auth_identities/${identityId}`, {
    provider:         'firebase',
    provider_subject: 'wrong-uid',        // uid mismatch
    app_user_id:      'some-uuid',
  });
  await assert.rejects(
    () => provisionIdentity(db, CLAIMS_GOOGLE, NOW),
    { code: 'IDENTITY_INVARIANT_VIOLATION' },
  );
});

test('provisionIdentity: IDENTITY_INVARIANT_VIOLATION when app_user_id is missing', async () => {
  const db         = makeMemoryDb();
  const identityId = makeIdentityId(CLAIMS_GOOGLE.uid);
  db._store.set(`auth_identities/${identityId}`, {
    provider:         'firebase',
    provider_subject: CLAIMS_GOOGLE.uid,
    app_user_id:      '',                 // empty — treated as absent
  });
  await assert.rejects(
    () => provisionIdentity(db, CLAIMS_GOOGLE, NOW),
    { code: 'IDENTITY_INVARIANT_VIOLATION' },
  );
});

// ── Group 5 (cont.): input validation ────────────────────────────────────────

test('provisionIdentity: INVALID_CLAIMS_UID when uid is missing', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => provisionIdentity(db, { email_verified: true }, NOW),
    { code: 'INVALID_CLAIMS_UID' },
  );
});

test('provisionIdentity: INVALID_CLAIMS_EMAIL_VERIFIED when email_verified is not boolean', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => provisionIdentity(db, { uid: 'some-uid', email_verified: 'true' }, NOW),
    { code: 'INVALID_CLAIMS_EMAIL_VERIFIED' },
  );
});

test('provisionIdentity: INVALID_NOW when now is not a valid Date', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => provisionIdentity(db, CLAIMS_GOOGLE, 'not-a-date'),
    { code: 'INVALID_NOW' },
  );
});

// ── Group 6: getIdentityByUid ─────────────────────────────────────────────────

test('getIdentityByUid: returns identity data when exists', async () => {
  const db         = makeMemoryDb();
  const uid        = CLAIMS_GOOGLE.uid;
  const identityId = makeIdentityId(uid);
  const docData    = { identity_id: identityId, provider: 'firebase', provider_subject: uid, app_user_id: 'some-uuid' };
  db._store.set(`auth_identities/${identityId}`, docData);

  const result = await getIdentityByUid(db, uid);
  assert.deepEqual(result, docData);
});

test('getIdentityByUid: returns null when not found', async () => {
  const db     = makeMemoryDb();
  const result = await getIdentityByUid(db, CLAIMS_GOOGLE.uid);
  assert.equal(result, null);
});

test('getIdentityByUid: reads from correct path', async () => {
  const uid          = CLAIMS_GOOGLE.uid;
  const expectedPath = `auth_identities/${makeIdentityId(uid)}`;
  let   accessedPath = null;

  const mockDb = {
    collection: (col) => ({
      doc: (id) => {
        accessedPath = `${col}/${id}`;
        return { get: async () => ({ exists: false, data: () => undefined }) };
      },
    }),
  };

  await getIdentityByUid(mockDb, uid);
  assert.equal(accessedPath, expectedPath);
});
