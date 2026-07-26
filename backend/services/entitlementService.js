'use strict';

/**
 * Checks whether uid holds an active, currently-valid entitlement for
 * capability + scopeType + scopeId.
 *
 * Entitlement collection: users/{uid}/entitlements/
 * Doc ID convention:      {purchaseId}--{grantIndex}
 * Supports multiple grants per purchase (bundle) and multiple purchases.
 *
 * @param {object} db          - Firestore instance
 * @param {string} uid
 * @param {string} capability  - e.g. 'tuvi.questions.full'
 * @param {string} scopeType   - 'profile' | 'account'
 * @param {string} scopeId     - profileId, or 'account' for account-scoped
 * @returns {{ granted: boolean, reason?: 'NOT_FOUND'|'EXPIRED'|'NOT_YET_VALID' }}
 */
async function checkEntitlement(db, uid, capability, scopeType, scopeId) {
  const snapshot = await db
    .collection(`users/${uid}/entitlements`)
    .where('capability', '==', capability)
    .where('scopeType',  '==', scopeType)
    .where('scopeId',    '==', scopeId)
    .where('status',     '==', 'active')
    .get();

  const now = Date.now();
  let seenExpired     = false;
  let seenNotYetValid = false;

  for (const doc of snapshot.docs) {
    const e = doc.data();

    // Belt-and-suspenders: query should filter these, but guard in code too
    if (e.status !== 'active') continue;

    const validFromMs = toMs(e.validFrom);
    const expiresAtMs = toMs(e.expiresAt);

    if (validFromMs !== null && validFromMs > now) { seenNotYetValid = true; continue; }
    if (expiresAtMs !== null && expiresAtMs <= now) { seenExpired     = true; continue; }

    return { granted: true };
  }

  if (seenExpired)     return { granted: false, reason: 'EXPIRED' };
  if (seenNotYetValid) return { granted: false, reason: 'NOT_YET_VALID' };
  return { granted: false, reason: 'NOT_FOUND' };
}

function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

module.exports = { checkEntitlement };
