'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  suppressMarketingEmail,
  isMarketingSuppressed,
  buildUnsubscribeUrls,
} = require('./emailPreferences');

const SECRET = 'test-unsubscribe-secret-value';

function makeDb() {
  const store = new Map();
  return {
    collection: () => ({ doc: (id) => ({
      set: async (data) => store.set(id, { ...(store.get(id) || {}), ...data }),
      get: async () => ({ exists: store.has(id), data: () => store.get(id) }),
    }) }),
    store,
  };
}

test('unsubscribe token round-trips a normalized email', () => {
  const token = createUnsubscribeToken(' User@Example.COM ', { secret: SECRET });
  assert.deepEqual(verifyUnsubscribeToken(token, { secret: SECRET }), { email: 'user@example.com' });
});

test('unsubscribe token rejects tampering and the wrong key', () => {
  const token = createUnsubscribeToken('user@example.com', { secret: SECRET });
  assert.equal(verifyUnsubscribeToken(token + 'x', { secret: SECRET }), null);
  assert.equal(verifyUnsubscribeToken(token, { secret: 'different' }), null);
});

test('marketing suppression stores only an email hash and is idempotent', async () => {
  const db = makeDb();
  await suppressMarketingEmail(db, 'user@example.com', { now: new Date('2026-07-17T00:00:00Z') });
  await suppressMarketingEmail(db, 'USER@example.com');
  assert.equal(await isMarketingSuppressed(db, 'user@example.com'), true);
  assert.equal(db.store.size, 1);
  assert.ok(!JSON.stringify([...db.store.values()]).includes('user@example.com'));
});

test('buildUnsubscribeUrls creates page and one-click URLs with the same valid token', () => {
  const urls = buildUnsubscribeUrls('user@example.com', { secret: SECRET, baseUrl: 'https://tuviai.net/' });
  assert.match(urls.pageUrl, /^https:\/\/tuviai\.net\/unsubscribe\/\?token=/);
  assert.match(urls.oneClickUrl, /^https:\/\/tuviai\.net\/api\/email\/unsubscribe\?token=/);
  const token = new URL(urls.pageUrl).searchParams.get('token');
  assert.deepEqual(verifyUnsubscribeToken(token, { secret: SECRET }), { email: 'user@example.com' });
});
