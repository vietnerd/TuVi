'use strict';

/**
 * Idempotent promo code seed script.
 *
 * Security: Raw promo codes are NEVER written to Firestore.
 * Doc ID = SHA-256(normalize(code)); only codeHash is stored in the doc.
 * The source JSON file (promos-v1.json) must be kept out of version control.
 *
 * Modes (CLI):
 *   --dry-run  (no emulator)   Lists all codes as NEW without any Firestore connection.
 *   --dry-run  (+ emulator)    Diffs against emulator state, no writes.
 *   (emulator only, no flag)   Writes to local emulator.
 *
 * Usage:
 *   node scripts/seed-promos.js --dry-run
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-promos.js
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-promos.js --dry-run
 */

const crypto = require('node:crypto');

// ── Normalization + hashing (mirrors promoService.js — kept standalone) ───────

function normalizeCode(raw) {
  return String(raw).trim().toUpperCase();
}

function hashCode(normalized) {
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

// ── Validation ────────────────────────────────────────────────────────────────

const REQUIRED_STRING = (key) => `missing or empty '${key}'`;

/**
 * Validates a single promo definition from the JSON file.
 * Throws with a descriptive message on the first violation.
 */
function validatePromo(p) {
  if (!p.code || typeof p.code !== 'string' || !p.code.trim()) {
    throw new Error(REQUIRED_STRING('code'));
  }
  if (!Number.isInteger(p.version) || p.version < 1) {
    throw new Error(`[${p.code}] version must be a positive integer`);
  }
  if (!p.productId || typeof p.productId !== 'string' || !p.productId.trim()) {
    throw new Error(`[${p.code}] ${REQUIRED_STRING('productId')}`);
  }
  if (p.maxUses !== null && p.maxUses !== undefined) {
    if (!Number.isInteger(p.maxUses) || p.maxUses < 1) {
      throw new Error(`[${p.code}] maxUses must be a positive integer or null`);
    }
  }
  if (!Number.isInteger(p.perUserLimit) || p.perUserLimit < 1) {
    throw new Error(`[${p.code}] perUserLimit must be a positive integer`);
  }
}

// ── Core seed logic ───────────────────────────────────────────────────────────

/**
 * Seeds promo codes idempotently.
 * - Doc ID = SHA-256(normalize(code)).
 * - Raw code is stripped from the Firestore doc.
 * - Skips if stored version >= incoming version.
 * - On update, preserves runtime state (usedCount, status, createdAt).
 *
 * @param {object}   db
 * @param {object[]} promos   - Array from the JSON file (includes 'code' for hashing only)
 * @param {object}   [opts]
 * @param {boolean}  [opts.dryRun=false]
 * @param {Function} [opts.log=console.log]
 * @returns {{ seeded: number, updated: number, skipped: number }}
 */
async function seedPromos(db, promos, opts = {}) {
  const { dryRun = false, log = console.log } = opts;
  const results = { seeded: 0, updated: 0, skipped: 0 };
  const now     = new Date();

  for (const promo of promos) {
    validatePromo(promo);

    const normalized = normalizeCode(promo.code);
    const codeHash   = hashCode(normalized);
    const ref        = db.collection('promo_codes').doc(codeHash);
    const snap       = await ref.get();

    // Strip 'code' field — raw code must not be stored in Firestore
    const { code: _omit, ...rest } = promo;
    const docData = {
      ...rest,
      codeHash,
      status:    'active',
      usedCount: 0,
    };

    const label = `[${normalized}] hash:${codeHash.slice(0, 8)}…`;

    if (!snap.exists) {
      if (!dryRun) {
        await ref.set({ ...docData, createdAt: now, updatedAt: now });
      }
      log(`  ✓ ${label} [NEW] v${promo.version}${dryRun ? ' (dry-run)' : ''}`);
      results.seeded++;
      continue;
    }

    const existing = snap.data();

    if (existing.version >= promo.version) {
      log(`  — ${label} [SKIP] stored v${existing.version} >= incoming v${promo.version}`);
      results.skipped++;
      continue;
    }

    if (!dryRun) {
      // Preserve runtime state accumulated since seeding
      await ref.set({
        ...docData,
        usedCount: existing.usedCount  ?? 0,
        status:    existing.status     ?? 'active',
        createdAt: existing.createdAt,
        updatedAt: now,
      });
    }
    log(`  ↑ ${label} [UPDATE] v${existing.version} → v${promo.version}${dryRun ? ' (dry-run)' : ''}`);
    results.updated++;
  }

  return results;
}

// ── Minimal no-op db for dry-run without emulator ────────────────────────────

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
  const args              = process.argv.slice(2);
  const dryRun            = args.includes('--dry-run');
  const isEmulator        = !!process.env.FIRESTORE_EMULATOR_HOST;
  // Deliberate escape hatch to seed real production Firestore (uses default
  // GOOGLE_APPLICATION_CREDENTIALS, same as the running backend). Must be
  // passed explicitly — this is the guardrail, not FIRESTORE_EMULATOR_HOST.
  const confirmProduction = args.includes('--confirm-production');

  if (!isEmulator && !confirmProduction) {
    if (!dryRun) {
      console.error(
        '[seed-promos] Refusing to run: no emulator detected and --dry-run not set.\n\n' +
        'Options:\n' +
        '  --dry-run                              Preview what would be seeded (no Firestore needed)\n' +
        '  FIRESTORE_EMULATOR_HOST=localhost:8080  Write to local emulator\n' +
        '  --confirm-production                    Write to PRODUCTION Firestore (uses GOOGLE_APPLICATION_CREDENTIALS) — combine with --dry-run first to preview\n',
      );
      process.exit(1);
    }
    console.log('[seed-promos] mode=DRY-RUN (no emulator — treating all as new)');
    const promos  = require('./promos-v1.json');
    const results = await seedPromos(makeEmptyDb(), promos, { dryRun: true });
    console.log(`[seed-promos] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`);
    return;
  }

  const admin = require('firebase-admin');
  if (admin.apps.length === 0) admin.initializeApp();
  const db = admin.firestore();

  const promos = require('./promos-v1.json');
  const modeLabel = dryRun
    ? (isEmulator ? 'DRY-RUN (emulator diff)' : 'DRY-RUN (production diff — no writes)')
    : (isEmulator ? 'EMULATOR WRITE' : 'PRODUCTION WRITE');
  console.log(`[seed-promos] mode=${modeLabel}`);
  console.log(`[seed-promos] seeding ${promos.length} promo code(s)…`);

  const results = await seedPromos(db, promos, { dryRun });
  console.log(`[seed-promos] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[seed-promos] fatal:', err);
    process.exit(1);
  });
}

module.exports = { seedPromos, normalizeCode, hashCode, validatePromo };
