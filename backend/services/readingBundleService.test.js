'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BUNDLE_IDS, getOrGenerateReadingBundle } = require('./readingBundleService');

function makeDb(profile = {}) {
  const store = new Map([['users/u1/profiles/p1', { ...profile }]]);
  function doc(path) {
    return {
      collection:name => ({ doc:id => doc(`${path}/${name}/${id}`) }),
      get:async () => ({ exists:store.has(path), data:() => store.get(path) }),
      update:async data => store.set(path, { ...(store.get(path) || {}), ...data }),
      _path:path,
    };
  }
  return {
    _store:store,
    collection:name => ({ doc:id => doc(`${name}/${id}`) }),
    runTransaction:async fn => fn({
      get:ref => ref.get(),
      update:(ref, data) => store.set(ref._path, { ...(store.get(ref._path) || {}), ...data }),
    }),
  };
}

function answers(prefix = 'Full') {
  return Object.fromEntries(BUNDLE_IDS.map(id => [id, `${prefix} reading content for ${id}`]));
}

test('generates all eight sections once and persists the completed bundle', async () => {
  const db = makeDb({ birthday:'1990-01-01' });
  let calls = 0;
  const result = await getOrGenerateReadingBundle(db, 'u1', 'p1', {}, 'vi', async () => {
    calls += 1; return answers();
  });
  assert.equal(result.status, 'done');
  assert.equal(calls, 1);
  assert.deepEqual(Object.keys(result.answers), BUNDLE_IDS);
  assert.equal(db._store.get('users/u1/profiles/p1').readingBundle.status, 'done');
});

test('completed bundle is a cache hit and never calls DeepSeek again', async () => {
  const cached = answers('Cached');
  const db = makeDb({ readingBundle:{ status:'done', answers:cached } });
  const result = await getOrGenerateReadingBundle(db, 'u1', 'p1', {}, 'vi', async () => {
    throw new Error('must not run');
  });
  assert.equal(result.cached, true);
  assert.deepEqual(result.answers, cached);
});

test('fresh generation lock returns processing instead of starting a duplicate call', async () => {
  const db = makeDb({ readingBundle:{ status:'generating', claimId:'other', startedAt:new Date() } });
  let calls = 0;
  const result = await getOrGenerateReadingBundle(db, 'u1', 'p1', {}, 'vi', async () => { calls += 1; return answers(); });
  assert.equal(result.status, 'processing');
  assert.equal(calls, 0);
});

test('invalid/incomplete model response marks bundle failed', async () => {
  const db = makeDb({});
  await assert.rejects(
    getOrGenerateReadingBundle(db, 'u1', 'p1', {}, 'vi', async () => ({ q_overview:'only one' })),
    /INVALID_READING_BUNDLE/,
  );
  assert.equal(db._store.get('users/u1/profiles/p1').readingBundle.status, 'failed');
});
