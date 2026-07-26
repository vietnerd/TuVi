'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeOwnershipChecker } = require('./ownership');

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Builds a minimal Firestore mock that returns { exists } or throws.
 * Simulates: db.collection().doc().collection().doc().get()
 */
function makeDb(existsOrError) {
  const getImpl = existsOrError instanceof Error
    ? async () => { throw existsOrError; }
    : async () => ({ exists: existsOrError });

  return {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({ get: getImpl })
        })
      })
    })
  };
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('profile exists under uid → returns true', async () => {
  const check = makeOwnershipChecker(makeDb(true));
  const result = await check('uid-A', 'prof-123');
  assert.equal(result, true);
});

test('profile not found under uid → returns false', async () => {
  const check = makeOwnershipChecker(makeDb(false));
  const result = await check('uid-A', 'prof-nonexistent');
  assert.equal(result, false);
});

test("profile of another user → returns false (path isolation: reads under uid-A, not uid-B)", async () => {
  // In reality Firestore won't find uid-B's profile under uid-A's path.
  // The mock simulates that by returning exists: false.
  const check = makeOwnershipChecker(makeDb(false));
  const result = await check('uid-A', 'prof-owned-by-uid-B');
  assert.equal(result, false);
});

test('Firestore error → throws (caller handles 500)', async () => {
  const firestoreError = new Error('Firestore unavailable');
  const check = makeOwnershipChecker(makeDb(firestoreError));

  await assert.rejects(
    () => check('uid-A', 'prof-123'),
    { message: 'Firestore unavailable' }
  );
});
