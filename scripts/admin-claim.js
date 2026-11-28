'use strict';

/**
 * Grants or revokes the Firebase `isAdmin` custom claim for one exact account.
 * Existing custom claims are preserved because setCustomUserClaims replaces the
 * complete claim object rather than merging it.
 *
 * Usage:
 *   node scripts/admin-claim.js --email owner@example.com --grant --dry-run
 *   node scripts/admin-claim.js --email owner@example.com --grant --confirm-production
 *   node scripts/admin-claim.js --uid FirebaseUid --revoke --confirm-production
 *
 * Credentials:
 *   Set GOOGLE_APPLICATION_CREDENTIALS to an ignored Firebase service-account
 *   JSON file, or run in an environment with Application Default Credentials.
 */

function nextClaims(currentClaims, grant, { superAdmin = false } = {}) {
  const claims = { ...(currentClaims || {}) };
  if (grant) {
    claims.isAdmin = true;
    if (superAdmin) claims.isSuperAdmin = true;
  } else if (superAdmin) {
    delete claims.isSuperAdmin;
  } else {
    delete claims.isAdmin;
    delete claims.isSuperAdmin;
  }
  return claims;
}

async function changeAdminClaim(firebaseAuth, user, { grant, superAdmin = false, dryRun = false } = {}) {
  if (!user?.uid) throw new Error('INVALID_USER');
  if (typeof grant !== 'boolean') throw new Error('INVALID_ACTION');
  if (grant && user.disabled) throw new Error('ADMIN_ACCOUNT_DISABLED');
  if (grant && !user.emailVerified) throw new Error('ADMIN_EMAIL_NOT_VERIFIED');

  const before = user.customClaims || {};
  const after = nextClaims(before, grant, { superAdmin });
  const wasAdmin = before.isAdmin === true;
  const willBeAdmin = after.isAdmin === true;
  const wasSuperAdmin = before.isSuperAdmin === true;
  const willBeSuperAdmin = after.isSuperAdmin === true;
  const changed = wasAdmin !== willBeAdmin || wasSuperAdmin !== willBeSuperAdmin;

  if (changed && !dryRun) {
    await firebaseAuth.setCustomUserClaims(user.uid, after);
  }

  return {
    uid: user.uid,
    email: user.email || null,
    wasAdmin,
    willBeAdmin,
    wasSuperAdmin,
    willBeSuperAdmin,
    changed,
    dryRun,
    preservedClaimKeys: Object.keys(after).filter(key => key !== 'isAdmin' && key !== 'isSuperAdmin').sort(),
  };
}

function parseArgs(argv) {
  const args = new Set(argv);
  const valueAfter = flag => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const email = valueAfter('--email');
  const uid = valueAfter('--uid');
  const grant = args.has('--grant');
  const revoke = args.has('--revoke');
  const superAdmin = args.has('--super');
  const dryRun = args.has('--dry-run');
  const confirmProduction = args.has('--confirm-production');

  if ((email ? 1 : 0) + (uid ? 1 : 0) !== 1) throw new Error('Provide exactly one of --email or --uid');
  if (grant === revoke) throw new Error('Provide exactly one of --grant or --revoke');
  if (!dryRun && !confirmProduction) {
    throw new Error('Refusing write without --confirm-production (run --dry-run first)');
  }
  return superAdmin
    ? { email, uid, grant, superAdmin, dryRun, confirmProduction }
    : { email, uid, grant, dryRun, confirmProduction };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const admin = require('firebase-admin');
  if (admin.apps.length === 0) admin.initializeApp();
  const firebaseAuth = admin.auth();
  const user = options.email
    ? await firebaseAuth.getUserByEmail(options.email)
    : await firebaseAuth.getUser(options.uid);

  // Exact-match defense even though Admin SDK lookups should already be exact.
  if (options.email && String(user.email || '').toLowerCase() !== options.email.toLowerCase()) {
    throw new Error('EMAIL_LOOKUP_MISMATCH');
  }

  const result = await changeAdminClaim(firebaseAuth, user, options);
  const mode = options.dryRun ? 'DRY-RUN' : 'PRODUCTION WRITE';
  const action = options.grant ? 'GRANT' : 'REVOKE';
  console.log(`[admin-claim] mode=${mode} action=${action}`);
  console.log(`[admin-claim] uid=${result.uid} email=${result.email || '<none>'}`);
  console.log(`[admin-claim] wasAdmin=${result.wasAdmin} willBeAdmin=${result.willBeAdmin} changed=${result.changed}`);
  console.log(`[admin-claim] preservedClaimKeys=${result.preservedClaimKeys.join(',') || '<none>'}`);
  if (result.dryRun && result.changed) console.log('[admin-claim] no write performed');
  if (!result.changed) console.log('[admin-claim] already in requested state; no write needed');
}

if (require.main === module) {
  main().catch(err => {
    console.error('[admin-claim] fatal:', err.code || err.message);
    process.exit(1);
  });
}

module.exports = { nextClaims, changeAdminClaim, parseArgs };
