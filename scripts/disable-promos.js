'use strict';

/**
 * One-off: disable promo codes by raw code value (hashed locally — the raw
 * code is never sent to or stored in Firestore). Mirrors the guardrails of
 * seed-promos.js: refuses to touch production without --confirm-production.
 *
 * Usage:
 *   node scripts/disable-promos.js CODE1 CODE2 --dry-run
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 node scripts/disable-promos.js CODE1
 *   node scripts/disable-promos.js CODE1 CODE2 --confirm-production
 */

const { normalizeCode, hashCode } = require('./seed-promos');

async function main() {
  const args   = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const confirmProduction = args.includes('--confirm-production');
  const codes  = args.filter(a => !a.startsWith('--'));
  const isEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;

  if (codes.length === 0) {
    console.error('[disable-promos] no codes given');
    process.exit(1);
  }
  if (!isEmulator && !confirmProduction && !dryRun) {
    console.error('[disable-promos] Refusing to run: no emulator and neither --dry-run nor --confirm-production set.');
    process.exit(1);
  }

  const admin = require('firebase-admin');
  if (admin.apps.length === 0) admin.initializeApp();
  const db = admin.firestore();

  for (const raw of codes) {
    const codeHash = hashCode(normalizeCode(raw));
    const ref  = db.collection('promo_codes').doc(codeHash);
    const snap = await ref.get();
    const label = `[${normalizeCode(raw)}] hash:${codeHash.slice(0, 8)}…`;
    if (!snap.exists) {
      console.log(`  — ${label} NOT FOUND (nothing to disable)`);
      continue;
    }
    if (snap.data().status === 'disabled') {
      console.log(`  — ${label} already disabled`);
      continue;
    }
    if (!dryRun) await ref.update({ status: 'disabled', updatedAt: new Date() });
    console.log(`  ✓ ${label} status → disabled${dryRun ? ' (dry-run)' : ''}`);
  }
}

main().catch((err) => { console.error('[disable-promos] fatal:', err); process.exit(1); });
