'use strict';

/**
 * Idempotent preset-question seed script.
 *
 * Modes (CLI):
 *   --dry-run  (no emulator)   Validates and lists all questions as NEW; no Firestore connection.
 *   --dry-run  (+ emulator)    Validates and diffs against emulator state; no writes.
 *   (emulator only)            Validates then writes to local emulator.
 *
 * Usage:
 *   node scripts/seed-questions.js --dry-run
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-questions.js
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-questions.js --dry-run
 */

// ── Validation ────────────────────────────────────────────────────────────────

const VALID_CATEGORIES = new Set([
  'tổng_quan', 'sự_nghiệp', 'tài_lộc', 'tình_duyên',
  'vận_hạn',   'phát_triển', 'quan_hệ', 'hành_động',
]);

function validateQuestion(q) {
  const errors = [];
  if (!q.qId   || typeof q.qId   !== 'string' || !q.qId.trim())         errors.push('missing/invalid qId');
  if (!Number.isInteger(q.version) || q.version < 1)                    errors.push('missing/invalid version');
  if (!Number.isInteger(q.order)   || q.order   < 1)                    errors.push('missing/invalid order');
  if (!VALID_CATEGORIES.has(q.category))                                 errors.push(`invalid category "${q.category}"`);
  if (!q.text       || typeof q.text       !== 'string' || !q.text.trim())       errors.push('missing/invalid text');
  if (!q.promptHint || typeof q.promptHint !== 'string' || !q.promptHint.trim()) errors.push('missing/invalid promptHint');
  if (typeof q.active !== 'boolean')                                     errors.push('missing/invalid active');
  return errors;
}

/**
 * Validates the full question list for per-field correctness AND cross-field
 * uniqueness (qId, order).
 *
 * @param {object[]} questions
 * @returns {string[]} array of error messages; empty if valid
 */
function validateQuestions(questions) {
  const errors  = [];
  const seenIds = new Set();
  const seenOrders = new Set();

  for (const q of questions) {
    const fieldErrors = validateQuestion(q);
    if (fieldErrors.length) {
      errors.push(`[${q.qId || '(unknown)'}] ${fieldErrors.join('; ')}`);
    }
    if (q.qId) {
      if (seenIds.has(q.qId)) errors.push(`duplicate qId: "${q.qId}"`);
      seenIds.add(q.qId);
    }
    if (q.order) {
      if (seenOrders.has(q.order)) errors.push(`duplicate order: ${q.order}`);
      seenOrders.add(q.order);
    }
  }

  return errors;
}

// ── Core seed logic (injectable db) ──────────────────────────────────────────

/**
 * @param {object}   db
 * @param {object[]} questions
 * @param {object}   options
 * @param {boolean}  [options.dryRun=false]
 * @param {Function} [options.log=console.log]
 * @returns {{ seeded: number, updated: number, skipped: number }}
 * @throws if validation fails
 */
async function seedQuestions(db, questions, options = {}) {
  const { dryRun = false, log = console.log } = options;

  const errors = validateQuestions(questions);
  if (errors.length) {
    throw new Error(`Validation failed:\n  ${errors.join('\n  ')}`);
  }

  const results = { seeded: 0, updated: 0, skipped: 0 };
  const now = new Date();

  for (const question of questions) {
    const { qId, version } = question;
    const ref  = db.collection('preset_questions').doc(qId);
    const snap = await ref.get();

    if (!snap.exists) {
      if (!dryRun) {
        await ref.set({ ...question, createdAt: now, updatedAt: now });
      }
      log(`  ✓ ${qId} [NEW] v${version}${dryRun ? ' (dry-run)' : ''}`);
      results.seeded++;
      continue;
    }

    const existing = snap.data();

    if (existing.version >= version) {
      log(`  — ${qId} [SKIP] stored v${existing.version} >= incoming v${version}`);
      results.skipped++;
      continue;
    }

    if (!dryRun) {
      await ref.set({ ...question, createdAt: existing.createdAt, updatedAt: now });
    }
    log(`  ↑ ${qId} [UPDATE] v${existing.version} → v${version}${dryRun ? ' (dry-run)' : ''}`);
    results.updated++;
  }

  return results;
}

// ── No-op db for dry-run without emulator ────────────────────────────────────

function makeEmptyDb() {
  return {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
      }),
    }),
  };
}

// ── CLI entry point ───────────────────────────────────────────────────────────

async function main() {
  const args       = process.argv.slice(2);
  const dryRun     = args.includes('--dry-run');
  const isEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;
  const confirmProduction = args.includes('--confirm-production');
  const questions  = require('./questions-v1.json');

  if (!isEmulator && !confirmProduction) {
    if (!dryRun) {
      console.error(
        '[seed-questions] Refusing to run: no emulator detected and --dry-run not set.\n' +
        '\n' +
        'Options:\n' +
        '  --dry-run                              Preview what would be seeded (no Firestore needed)\n' +
        '  FIRESTORE_EMULATOR_HOST=localhost:8080  Write to local emulator\n' +
        '  --confirm-production                    Write to PRODUCTION Firestore — combine with --dry-run first\n'
      );
      process.exit(1);
    }
    console.log('[seed-questions] mode=DRY-RUN (no emulator — treating all as new)');
    const results = await seedQuestions(makeEmptyDb(), questions, { dryRun: true });
    console.log(
      `[seed-questions] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`
    );
    return;
  }

  const admin = require('firebase-admin');
  if (admin.apps.length === 0) admin.initializeApp();
  const db = admin.firestore();

  const modeLabel = dryRun
    ? (isEmulator ? 'DRY-RUN (emulator diff)' : 'DRY-RUN (production diff — no writes)')
    : (isEmulator ? 'EMULATOR WRITE' : 'PRODUCTION WRITE');
  console.log(`[seed-questions] mode=${modeLabel}`);
  console.log(`[seed-questions] seeding ${questions.length} question(s)...`);

  const results = await seedQuestions(db, questions, { dryRun });
  console.log(
    `[seed-questions] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[seed-questions] fatal:', err);
    process.exit(1);
  });
}

module.exports = { seedQuestions, validateQuestions, validateQuestion, VALID_CATEGORIES };
