'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const bodyParser = require('body-parser');
const { makeRouter, buildAppVerificationLink } = require('./emailVerification');

const UID   = 'uid_email_verify';
const EMAIL = 'user@example.com';
// lang=en mirrors what the Admin SDK really emits — the route must rewrite it.
const LINK  = 'https://example.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=secret123&lang=en';

function makeMemoryDb() {
  const store = new Map();
  function makeDocRef(path) {
    return {
      collection: (sub) => ({ doc: (id) => makeDocRef(`${path}/${sub}/${id}`) }),
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
      set: async (data) => { store.set(path, { ...data }); },
    };
  }
  return {
    collection: (col) => ({ doc: (id) => makeDocRef(`${col}/${id}`) }),
    _store: store,
  };
}

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};

function makeFirebaseAuthStub({ user, getUserError, linkError } = {}) {
  const calls = { generateArgs: null };
  return {
    calls,
    getUser: async () => {
      if (getUserError) throw getUserError;
      return { email: EMAIL, emailVerified: false, ...user };
    },
    generateEmailVerificationLink: async (email, actionCodeSettings) => {
      calls.generateArgs = { email, actionCodeSettings };
      if (linkError) throw linkError;
      return LINK;
    },
  };
}

function makeSendEmailStub(result = { sent: true }) {
  const calls = [];
  const fn = async (args) => { calls.push(args); return result; };
  fn.calls = calls;
  return fn;
}

function startServer({ db, firebaseAuth, opts = {} }) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({ db, firebaseAuth, opts: { sessionAuth: stubSessionAuth, ...opts } }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

function closeServer(server) {
  return new Promise(resolve => server.close(resolve));
}

function post(server) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port:     server.address().port,
      path:     '/api/auth/send-verification',
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': 2 },
    }, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}'), raw }));
    });
    req.on('error', reject);
    req.write('{}');
    req.end();
  });
}

const STATE_PATH = `users/${UID}/email_verification/state`;

test('happy path: sends via SendGrid to the account email and records lastSentAt', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const now = new Date('2026-07-14T10:00:00Z');
  const server = startServer({ db, firebaseAuth: makeFirebaseAuthStub(), opts: { sendEmail, getNow: () => now } });
  try {
    const res = await post(server);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { sent: true });
    assert.equal(sendEmail.calls.length, 1);
    assert.equal(sendEmail.calls[0].to, EMAIL);
    // One click now lands on our handler, not Firebase's second-confirm page.
    const expectedLink = 'https://tuviai.net/verify-email/?mode=verifyEmail&oobCode=secret123&lang=vi';
    assert.ok(sendEmail.calls[0].html.includes(expectedLink));
    assert.ok(sendEmail.calls[0].text.includes(expectedLink));
    assert.ok(!sendEmail.calls[0].html.includes('firebaseapp.com/__/auth/action'));
    assert.equal(db._store.get(STATE_PATH).lastSentAt, now);
  } finally { await closeServer(server); }
});

test('buildAppVerificationLink: uses the configured app origin and copies only the one-time code', () => {
  const raw = 'https://example.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc123&apiKey=public-key&continueUrl=https%3A%2F%2Fevil.example';
  const result = new URL(buildAppVerificationLink(raw, 'http://localhost:3005'));
  assert.equal(result.origin, 'http://localhost:3005');
  assert.equal(result.pathname, '/verify-email/');
  assert.equal(result.searchParams.get('mode'), 'verifyEmail');
  assert.equal(result.searchParams.get('oobCode'), 'abc123');
  assert.equal(result.searchParams.get('lang'), 'vi');
  assert.equal(result.searchParams.has('apiKey'), false);
  assert.equal(result.searchParams.has('continueUrl'), false);
});

test('buildAppVerificationLink: rejects a malformed Firebase link with no action code', () => {
  assert.throws(
    () => buildAppVerificationLink('https://example.firebaseapp.com/__/auth/action?mode=verifyEmail', 'https://tuviai.net'),
    /VERIFICATION_LINK_MISSING_OOB_CODE/,
  );
});

test('the verification link never appears in the HTTP response', async () => {
  const db = makeMemoryDb();
  const server = startServer({ db, firebaseAuth: makeFirebaseAuthStub(), opts: { sendEmail: makeSendEmailStub() } });
  try {
    const res = await post(server);
    assert.equal(res.status, 200);
    assert.ok(!res.raw.includes('oobCode'), 'link must only go out in the email');
  } finally { await closeServer(server); }
});

test('already verified: 200 alreadyVerified, no email sent', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const server = startServer({
    db,
    firebaseAuth: makeFirebaseAuthStub({ user: { emailVerified: true } }),
    opts: { sendEmail },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { sent: false, alreadyVerified: true });
    assert.equal(sendEmail.calls.length, 0);
  } finally { await closeServer(server); }
});

test('account has no email yet: 409 NO_EMAIL', async () => {
  const db = makeMemoryDb();
  const server = startServer({
    db,
    firebaseAuth: makeFirebaseAuthStub({ user: { email: undefined } }),
    opts: { sendEmail: makeSendEmailStub() },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'NO_EMAIL');
  } finally { await closeServer(server); }
});

test('cooldown: recent send → 429 with remaining retryAfterSeconds, no email', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const now = new Date('2026-07-14T10:00:30Z');
  db._store.set(STATE_PATH, { lastSentAt: new Date('2026-07-14T10:00:00Z'), email: EMAIL });
  const server = startServer({
    db, firebaseAuth: makeFirebaseAuthStub(),
    opts: { sendEmail, getNow: () => now, cooldownMs: 60000 },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 429);
    assert.equal(res.body.error, 'COOLDOWN');
    assert.equal(res.body.retryAfterSeconds, 30);
    assert.equal(sendEmail.calls.length, 0);
  } finally { await closeServer(server); }
});

test('cooldown: handles a real Firestore Timestamp-like lastSentAt (toMillis), not just Date', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const now = new Date('2026-07-14T10:00:30Z');
  // Timestamp double: no meaningful Date coercion, only toMillis — comparing
  // it directly to a Date would silently misbehave (see CLAUDE.md trap).
  db._store.set(STATE_PATH, { lastSentAt: { toMillis: () => new Date('2026-07-14T10:00:00Z').getTime() }, email: EMAIL });
  const server = startServer({
    db, firebaseAuth: makeFirebaseAuthStub(),
    opts: { sendEmail, getNow: () => now, cooldownMs: 60000 },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 429);
    assert.equal(sendEmail.calls.length, 0);
  } finally { await closeServer(server); }
});

test('cooldown elapsed: sends again and refreshes lastSentAt', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const now = new Date('2026-07-14T10:02:00Z');
  db._store.set(STATE_PATH, { lastSentAt: new Date('2026-07-14T10:00:00Z'), email: EMAIL });
  const server = startServer({
    db, firebaseAuth: makeFirebaseAuthStub(),
    opts: { sendEmail, getNow: () => now, cooldownMs: 60000 },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 200);
    assert.equal(sendEmail.calls.length, 1);
    assert.equal(db._store.get(STATE_PATH).lastSentAt, now);
  } finally { await closeServer(server); }
});

test('SendGrid failure: 502 EMAIL_SEND_FAILED and lastSentAt NOT written — immediate retry stays possible', async () => {
  const db = makeMemoryDb();
  const server = startServer({
    db, firebaseAuth: makeFirebaseAuthStub(),
    opts: { sendEmail: makeSendEmailStub({ sent: false, reason: 'SEND_FAILED' }) },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 502);
    assert.equal(res.body.error, 'EMAIL_SEND_FAILED');
    assert.equal(db._store.get(STATE_PATH), undefined);
  } finally { await closeServer(server); }
});

test('Firebase account deleted under a live session: 401 INVALID_SESSION', async () => {
  const db = makeMemoryDb();
  const server = startServer({
    db,
    firebaseAuth: makeFirebaseAuthStub({ getUserError: Object.assign(new Error('gone'), { code: 'auth/user-not-found' }) }),
    opts: { sendEmail: makeSendEmailStub() },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'INVALID_SESSION');
  } finally { await closeServer(server); }
});

test('generateEmailVerificationLink failure: 500 INTERNAL_ERROR, nothing sent', async () => {
  const db = makeMemoryDb();
  const sendEmail = makeSendEmailStub();
  const server = startServer({
    db,
    firebaseAuth: makeFirebaseAuthStub({ linkError: new Error('link boom') }),
    opts: { sendEmail },
  });
  try {
    const res = await post(server);
    assert.equal(res.status, 500);
    assert.equal(res.body.error, 'INTERNAL_ERROR');
    assert.equal(sendEmail.calls.length, 0);
  } finally { await closeServer(server); }
});

test('EMAIL_VERIFICATION_CONTINUE_URL: passed as actionCodeSettings.url when set, omitted when unset', async () => {
  const old = process.env.EMAIL_VERIFICATION_CONTINUE_URL;
  try {
    process.env.EMAIL_VERIFICATION_CONTINUE_URL = 'https://tuviai.net/app';
    let fbAuth = makeFirebaseAuthStub();
    let server = startServer({ db: makeMemoryDb(), firebaseAuth: fbAuth, opts: { sendEmail: makeSendEmailStub() } });
    try {
      await post(server);
      assert.deepEqual(fbAuth.calls.generateArgs, { email: EMAIL, actionCodeSettings: { url: 'https://tuviai.net/app' } });
    } finally { await closeServer(server); }

    delete process.env.EMAIL_VERIFICATION_CONTINUE_URL;
    fbAuth = makeFirebaseAuthStub();
    server = startServer({ db: makeMemoryDb(), firebaseAuth: fbAuth, opts: { sendEmail: makeSendEmailStub() } });
    try {
      await post(server);
      assert.deepEqual(fbAuth.calls.generateArgs, { email: EMAIL, actionCodeSettings: undefined });
    } finally { await closeServer(server); }
  } finally {
    if (old === undefined) delete process.env.EMAIL_VERIFICATION_CONTINUE_URL;
    else process.env.EMAIL_VERIFICATION_CONTINUE_URL = old;
  }
});
