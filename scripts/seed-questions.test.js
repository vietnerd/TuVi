'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const {
  seedQuestions,
  validateQuestions,
  validateQuestion,
  VALID_CATEGORIES,
} = require('./seed-questions');

// ── In-memory Firestore test double ──────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function docRef(col, id) {
    const key = `${col}/${id}`;
    return {
      get:  async () => {
        const data = store.get(key);
        return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
      },
      set:  async (data) => { store.set(key, { ...data }); },
    };
  }

  return {
    collection: (col) => ({ doc: (id) => docRef(col, id) }),
    _get:   (key) => store.get(key),
    _store: store,
  };
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const Q1 = {
  qId: 'q_overview', version: 1, order: 1, category: 'tổng_quan', active: true,
  text: 'Điểm mạnh và điểm yếu nổi bật trong lá số của tôi là gì?',
  promptHint: 'Phân tích cung Mệnh.',
};
const Q2 = {
  qId: 'q_career', version: 1, order: 2, category: 'sự_nghiệp', active: true,
  text: 'Công việc nào phù hợp?',
  promptHint: 'Phân tích cung Quan Lộc.',
};
const Q1_V2 = { ...Q1, version: 2, text: 'Điểm mạnh nổi bật là gì? (cập nhật)' };

const ALL_8 = require('./questions-v1.json');

function nolog() {}

// ── Validation unit tests ─────────────────────────────────────────────────────

test('validateQuestion: valid question → no errors', () => {
  assert.deepEqual(validateQuestion(Q1), []);
});

test('validateQuestion: missing qId → error', () => {
  const errors = validateQuestion({ ...Q1, qId: '' });
  assert.ok(errors.some(e => e.includes('qId')));
});

test('validateQuestion: invalid version → error', () => {
  assert.ok(validateQuestion({ ...Q1, version: 0 }).some(e => e.includes('version')));
  assert.ok(validateQuestion({ ...Q1, version: '1' }).some(e => e.includes('version')));
});

test('validateQuestion: invalid order → error', () => {
  assert.ok(validateQuestion({ ...Q1, order: 0 }).some(e => e.includes('order')));
});

test('validateQuestion: invalid category → error', () => {
  const errors = validateQuestion({ ...Q1, category: 'unknown_cat' });
  assert.ok(errors.some(e => e.includes('category')));
});

test('validateQuestion: empty text → error', () => {
  assert.ok(validateQuestion({ ...Q1, text: '' }).some(e => e.includes('text')));
  assert.ok(validateQuestion({ ...Q1, text: '   ' }).some(e => e.includes('text')));
});

test('validateQuestion: missing promptHint → error', () => {
  assert.ok(validateQuestion({ ...Q1, promptHint: '' }).some(e => e.includes('promptHint')));
});

test('validateQuestion: non-boolean active → error', () => {
  assert.ok(validateQuestion({ ...Q1, active: 'true' }).some(e => e.includes('active')));
});

// ── Cross-list validation ─────────────────────────────────────────────────────

test('validateQuestions: duplicate qId → error', () => {
  const errors = validateQuestions([Q1, { ...Q1, order: 99 }]);
  assert.ok(errors.some(e => e.includes('duplicate qId')));
});

test('validateQuestions: duplicate order → error', () => {
  const errors = validateQuestions([Q1, { ...Q2, order: 1 }]);
  assert.ok(errors.some(e => e.includes('duplicate order')));
});

test('validateQuestions: all 8 production questions are valid', () => {
  const errors = validateQuestions(ALL_8);
  assert.deepEqual(errors, [], `Validation errors: ${errors.join('; ')}`);
});

test('all 8 questions have unique qIds', () => {
  const ids = ALL_8.map(q => q.qId);
  assert.equal(new Set(ids).size, ids.length, 'qIds must be unique');
});

test('all 8 questions have unique orders', () => {
  const orders = ALL_8.map(q => q.order);
  assert.equal(new Set(orders).size, orders.length, 'orders must be unique');
});

test('all 8 categories are in VALID_CATEGORIES', () => {
  for (const q of ALL_8) {
    assert.ok(VALID_CATEGORIES.has(q.category), `"${q.category}" not in VALID_CATEGORIES`);
  }
});

test('all 8 questions have non-empty text and promptHint', () => {
  for (const q of ALL_8) {
    assert.ok(q.text.trim(),       `${q.qId} has empty text`);
    assert.ok(q.promptHint.trim(), `${q.qId} has empty promptHint`);
  }
});

// ── Seed behavior ─────────────────────────────────────────────────────────────

test('first run: seeds all questions', async () => {
  const db     = makeMemoryDb();
  const result = await seedQuestions(db, [Q1, Q2], { log: nolog });

  assert.equal(result.seeded,  2);
  assert.equal(result.updated, 0);
  assert.equal(result.skipped, 0);
  assert.ok(db._get('preset_questions/q_overview'));
  assert.ok(db._get('preset_questions/q_career'));
});

test('idempotent: second run with same version → all skipped', async () => {
  const db = makeMemoryDb();
  await seedQuestions(db, [Q1, Q2], { log: nolog });
  const result = await seedQuestions(db, [Q1, Q2], { log: nolog });

  assert.equal(result.skipped, 2);
  assert.equal(result.seeded,  0);
  assert.equal(result.updated, 0);
  assert.equal(db._store.size, 2, 'no extra documents created');
});

test('idempotent: running 5 times produces exactly same state', async () => {
  const db = makeMemoryDb();
  for (let i = 0; i < 5; i++) {
    await seedQuestions(db, [Q1, Q2], { log: nolog });
  }
  assert.equal(db._store.size, 2);
});

test('version bump: updates question, preserves createdAt', async () => {
  const db = makeMemoryDb();
  await seedQuestions(db, [Q1], { log: nolog });
  const originalCreatedAt = db._get('preset_questions/q_overview').createdAt;

  const result = await seedQuestions(db, [Q1_V2], { log: nolog });

  assert.equal(result.updated, 1);
  const stored = db._get('preset_questions/q_overview');
  assert.equal(stored.version, 2);
  assert.equal(stored.text, Q1_V2.text);
  assert.deepEqual(stored.createdAt, originalCreatedAt, 'createdAt must be preserved');
});

test('stored version higher than incoming → skips, no downgrade', async () => {
  const db = makeMemoryDb();
  await seedQuestions(db, [Q1_V2], { log: nolog });       // seed v2
  const result = await seedQuestions(db, [Q1], { log: nolog }); // attempt v1

  assert.equal(result.skipped, 1);
  assert.equal(db._get('preset_questions/q_overview').version, 2);
});

test('dry-run: counts changes but writes nothing', async () => {
  const db     = makeMemoryDb();
  const result = await seedQuestions(db, [Q1, Q2], { dryRun: true, log: nolog });

  assert.equal(result.seeded, 2);
  assert.equal(db._store.size, 0, 'dry-run must not write to db');
});

test('seed all 8 production questions → 8 seeded, 0 updated, 0 skipped', async () => {
  const db     = makeMemoryDb();
  const result = await seedQuestions(db, ALL_8, { log: nolog });

  assert.equal(result.seeded,  8);
  assert.equal(result.updated, 0);
  assert.equal(result.skipped, 0);
  assert.equal(db._store.size, 8);
});

test('seed all 8 twice → second run all skipped', async () => {
  const db = makeMemoryDb();
  await seedQuestions(db, ALL_8, { log: nolog });
  const result = await seedQuestions(db, ALL_8, { log: nolog });

  assert.equal(result.skipped, 8);
  assert.equal(db._store.size, 8);
});

test('validation error: throws before any write', async () => {
  const db = makeMemoryDb();
  const bad = { ...Q1, category: 'invalid_cat' };

  await assert.rejects(
    () => seedQuestions(db, [bad], { log: nolog }),
    /Validation failed/
  );
  assert.equal(db._store.size, 0, 'nothing must be written when validation fails');
});
