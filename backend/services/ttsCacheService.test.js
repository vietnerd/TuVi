'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const { getOrGenerateTtsAudio, consumeDailyTtsBudget, textHash, todayStr } = require('./ttsCacheService');

// ── In-memory Firestore double (transaction-capable, dotted subcollection paths) ──

function makeMemoryDb() {
  const store = new Map();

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
    };
  }
  function makeColRef(path) {
    return { doc: (id) => makeDocRef(`${path}/${id}`) };
  }

  // Real Firestore serializes conflicting transactions on the same doc(s) —
  // this double must too, or concurrent-request tests would see two
  // transactions interleave their reads before either commits, which a real
  // optimistic-concurrency transaction would instead retry/serialize away.
  let lockChain = Promise.resolve();

  return {
    collection: (col) => makeColRef(col),
    runTransaction: (fn) => {
      const run = lockChain.then(async () => {
        const writes = [];
        const tx = {
          get: async (ref) => ref.get(),
          set: (ref, data, opts) => { writes.push({ path: ref._path, data, merge: opts && opts.merge }); },
        };
        const result = await fn(tx);
        for (const w of writes) {
          const base = w.merge ? (store.get(w.path) || {}) : {};
          store.set(w.path, { ...base, ...w.data });
        }
        return result;
      });
      lockChain = run.catch(() => {});
      return run;
    },
    _store: store,
  };
}

// ── Fake Cloud Storage bucket double ───────────────────────────────────────────

function makeFakeBucket() {
  const files = new Map();
  return {
    _files: files,
    file: (path) => ({
      save: async (buf) => { files.set(path, buf); },
      download: async () => [files.get(path)],
    }),
  };
}

const BASE = { uid: 'u1', profileId: 'p1', answerKey: 'q_career', text: 'Bạn sẽ gặp nhiều may mắn trong sự nghiệp.' };

test('cache miss: generates via synthesizeFn, uploads, and caches', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let calls = 0;
  const synth = async (text) => { calls++; return Buffer.from('audio-for:' + text); };

  const audio = await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now: new Date('2026-07-16T00:00:00Z') });

  assert.equal(calls, 1);
  assert.equal(audio.toString(), 'audio-for:' + BASE.text);
  const cacheDoc = db._store.get(`users/u1/profiles/p1/ttsCache/q_career`);
  assert.equal(cacheDoc.status, 'done');
  assert.equal(cacheDoc.textHash, textHash(BASE.text));
});

test('cache hit: identical text does NOT call synthesizeFn again', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let calls = 0;
  const synth = async (text) => { calls++; return Buffer.from('audio-for:' + text); };
  const now = new Date('2026-07-16T00:00:00Z');

  await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now });
  const audio2 = await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now });

  assert.equal(calls, 1, 'second call must be served from cache, not regenerate');
  assert.equal(audio2.toString(), 'audio-for:' + BASE.text);
});

test('text change (different hash) is treated as a cache miss, regenerates', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let calls = 0;
  const synth = async (text) => { calls++; return Buffer.from('audio-for:' + text); };
  const now = new Date('2026-07-16T00:00:00Z');

  await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now });
  const audio2 = await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, text: 'Văn bản đã thay đổi hoàn toàn.', now });

  assert.equal(calls, 2, 'a changed answer text must not be served stale cached audio');
  assert.equal(audio2.toString(), 'audio-for:Văn bản đã thay đổi hoàn toàn.');
});

test('concurrent requests for the same answer: only one calls synthesizeFn, the other gets the same audio via polling', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let calls = 0;
  const synth = async (text) => {
    calls++;
    await new Promise((r) => setTimeout(r, 50)); // simulate slow OpenAI call
    return Buffer.from('audio-for:' + text);
  };
  const now = new Date('2026-07-16T00:00:00Z');
  const opts = { ...BASE, now, pollIntervalMs: 10, pollMaxWaitMs: 2000 };

  const [a, b] = await Promise.all([
    getOrGenerateTtsAudio(db, bucket, synth, opts),
    getOrGenerateTtsAudio(db, bucket, synth, opts),
  ]);

  assert.equal(calls, 1, 'concurrent requests for the identical answer must trigger exactly one OpenAI call');
  assert.equal(a.toString(), b.toString());
});

test('stale generating lock (crashed instance) is reclaimed instead of blocked forever', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let calls = 0;
  const synth = async (text) => { calls++; return Buffer.from('audio-for:' + text); };

  // Simulate a lock left in 'generating' from 5 minutes ago (way past the 90s stale threshold).
  db._store.set('users/u1/profiles/p1/ttsCache/q_career', {
    textHash: textHash(BASE.text), status: 'generating', updatedAtMs: new Date('2026-07-16T00:00:00Z').getTime(),
  });

  const now = new Date('2026-07-16T00:05:00Z');
  const audio = await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now });

  assert.equal(calls, 1, 'a stale lock must be reclaimed, not waited on indefinitely');
  assert.equal(audio.toString(), 'audio-for:' + BASE.text);
});

test('synthesizeFn failure marks the cache doc failed (not stuck generating) and propagates the error', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  const synth = async () => { throw new Error('OpenAI down'); };

  await assert.rejects(
    () => getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now: new Date('2026-07-16T00:00:00Z') }),
    /OpenAI down/,
  );
  const cacheDoc = db._store.get('users/u1/profiles/p1/ttsCache/q_career');
  assert.equal(cacheDoc.status, 'failed');
});

test('after a failure, a fresh call can retry (failed status does not block reclaim)', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  let attempt = 0;
  const synth = async (text) => {
    attempt++;
    if (attempt === 1) throw new Error('transient failure');
    return Buffer.from('audio-for:' + text);
  };
  const now = new Date('2026-07-16T00:00:00Z');

  await assert.rejects(() => getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now }));
  const audio = await getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now });
  assert.equal(attempt, 2);
  assert.equal(audio.toString(), 'audio-for:' + BASE.text);
});

// ── Daily budget ────────────────────────────────────────────────────────────

test('consumeDailyTtsBudget: throws TTS_DAILY_LIMIT_REACHED once the per-user count is hit, does not increment past it', async () => {
  const db = makeMemoryDb();
  const now = new Date('2026-07-16T00:00:00Z');
  for (let i = 0; i < 20; i++) await consumeDailyTtsBudget(db, 'u1', 100, now);

  await assert.rejects(() => consumeDailyTtsBudget(db, 'u1', 100, now), /TTS_DAILY_LIMIT_REACHED/);
  const doc = db._store.get(`users/u1/ttsDaily/${todayStr(now)}`);
  assert.equal(doc.count, 20, 'the 21st attempt must not have incremented the counter');
});

test('consumeDailyTtsBudget: per-user limit does not affect a different uid', async () => {
  const db = makeMemoryDb();
  const now = new Date('2026-07-16T00:00:00Z');
  for (let i = 0; i < 20; i++) await consumeDailyTtsBudget(db, 'u1', 100, now);
  await consumeDailyTtsBudget(db, 'u2', 100, now); // must not throw
  const doc = db._store.get(`users/u2/ttsDaily/${todayStr(now)}`);
  assert.equal(doc.count, 1);
});

test('consumeDailyTtsBudget: throws TTS_GLOBAL_DAILY_CAP_REACHED when the system-wide char cap would be exceeded, even for a fresh uid', async () => {
  const db = makeMemoryDb();
  const now = new Date('2026-07-16T00:00:00Z');
  db._store.set(`system_counters/tts_daily_${todayStr(now)}`, { chars: 1_999_950, requests: 1 });

  await assert.rejects(() => consumeDailyTtsBudget(db, 'brand-new-user', 100, now), /TTS_GLOBAL_DAILY_CAP_REACHED/);
});

test('getOrGenerateTtsAudio: a daily-limit rejection marks the cache doc failed, not stuck generating', async () => {
  const db = makeMemoryDb();
  const bucket = makeFakeBucket();
  const now = new Date('2026-07-16T00:00:00Z');
  for (let i = 0; i < 20; i++) await consumeDailyTtsBudget(db, 'u1', 100, now);

  const synth = async () => Buffer.from('should not be called');
  await assert.rejects(() => getOrGenerateTtsAudio(db, bucket, synth, { ...BASE, now }), /TTS_DAILY_LIMIT_REACHED/);
  const cacheDoc = db._store.get('users/u1/profiles/p1/ttsCache/q_career');
  assert.equal(cacheDoc.status, 'failed');
});

test('todayStr: UTC calendar day string', () => {
  assert.equal(todayStr(new Date('2026-07-16T23:59:59Z')), '2026-07-16');
});

test('textHash: same text always produces the same hash, different text differs', () => {
  assert.equal(textHash('abc'), textHash('abc'));
  assert.notEqual(textHash('abc'), textHash('abd'));
});
