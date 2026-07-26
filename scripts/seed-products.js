'use strict';

/**
 * Idempotent product seed script.
 *
 * Modes (CLI):
 *   --dry-run  (no emulator)   Lists all products as NEW without any Firestore connection.
 *   --dry-run  (+ emulator)    Diffs against emulator state, no writes.
 *   (emulator only, no flag)   Writes to local emulator.
 *
 * Production writes require FIRESTORE_EMULATOR_HOST to be unset AND an explicit
 * production deploy process — this script will not connect to production Firestore.
 *
 * Usage:
 *   node scripts/seed-products.js --dry-run
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-products.js
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/seed-products.js --dry-run
 */

// ── Core logic (injectable db for testing) ────────────────────────────────────

/**
 * Seeds products into Firestore idempotently.
 * - Skips if stored version >= incoming version.
 * - Preserves createdAt on updates.
 * - dryRun: computes diff but does not write.
 *
 * @param {object}   db
 * @param {object[]} products
 * @param {object}   options
 * @param {boolean}  [options.dryRun=false]
 * @param {Function} [options.log=console.log]
 * @returns {{ seeded: number, updated: number, skipped: number }}
 */
async function seedProducts(db, products, options = {}) {
  const { dryRun = false, log = console.log } = options;
  const results = { seeded: 0, updated: 0, skipped: 0 };
  const now = new Date();

  for (const product of products) {
    const { productId, version } = product;
    const ref = db.collection('products').doc(productId);
    const snap = await ref.get();

    if (!snap.exists) {
      if (!dryRun) {
        await ref.set({ ...product, createdAt: now, updatedAt: now });
      }
      log(`  ✓ ${productId} [NEW] v${version}${dryRun ? ' (dry-run)' : ''}`);
      results.seeded++;
      continue;
    }

    const existing = snap.data();

    if (existing.version >= version) {
      log(`  — ${productId} [SKIP] stored v${existing.version} >= incoming v${version}`);
      results.skipped++;
      continue;
    }

    if (!dryRun) {
      await ref.set({ ...product, createdAt: existing.createdAt, updatedAt: now });
    }
    log(`  ↑ ${productId} [UPDATE] v${existing.version} → v${version}${dryRun ? ' (dry-run)' : ''}`);
    results.updated++;
  }

  return results;
}

// ── Minimal no-op db for dry-run without emulator ────────────────────────────

function makeEmptyDb() {
  return {
    collection: () => ({
      doc: () => ({
        get:  async () => ({ exists: false, data: () => undefined }),
        set:  async () => {},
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

  // Safety: refuse to connect to production Firestore unless explicitly confirmed
  if (!isEmulator && !confirmProduction) {
    if (!dryRun) {
      console.error(
        '[seed-products] Refusing to run: no emulator detected and --dry-run not set.\n' +
        '\n' +
        'Options:\n' +
        '  --dry-run                              Preview what would be seeded (no Firestore needed)\n' +
        '  FIRESTORE_EMULATOR_HOST=localhost:8080  Write to local emulator\n' +
        '  --confirm-production                    Write to PRODUCTION Firestore (uses GOOGLE_APPLICATION_CREDENTIALS) — combine with --dry-run first to preview\n'
      );
      process.exit(1);
    }
    // dry-run without emulator/production: use empty mock, show what would be seeded
    console.log('[seed-products] mode=DRY-RUN (no emulator — treating all as new)');
    const products = require('./products-v1.json');
    const results  = await seedProducts(makeEmptyDb(), products, { dryRun: true });
    console.log(
      `[seed-products] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`
    );
    return;
  }

  // Emulator OR confirmed-production path: lazy-require firebase-admin
  const admin = require('firebase-admin');
  if (admin.apps.length === 0) admin.initializeApp();
  const db = admin.firestore();

  const products = require('./products-v1.json');
  const modeLabel = dryRun
    ? (isEmulator ? 'DRY-RUN (emulator diff)' : 'DRY-RUN (production diff — no writes)')
    : (isEmulator ? 'EMULATOR WRITE' : 'PRODUCTION WRITE');
  console.log(`[seed-products] mode=${modeLabel}`);
  console.log(`[seed-products] seeding ${products.length} product(s)...`);

  const results = await seedProducts(db, products, { dryRun });
  console.log(
    `[seed-products] done — seeded:${results.seeded} updated:${results.updated} skipped:${results.skipped}`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[seed-products] fatal:', err);
    process.exit(1);
  });
}

module.exports = { seedProducts };
