'use strict';

/**
 * Resolves the scopeId for a single grant using the grant's scopeParam field.
 * Allows generic scope resolution without hardcoding 'profileId' everywhere.
 *
 * @param {object} grant    - { scopeType, scopeParam, capability }
 * @param {object} context  - { profileId, uid, ... }
 * @returns {string}
 */
function resolveScopeId(grant, context) {
  if (grant.scopeType === 'account') return 'account';
  const scopeId = context[grant.scopeParam];
  if (scopeId == null || scopeId === '') {
    throw new Error(`Grant scopeParam '${grant.scopeParam}' not found in context`);
  }
  return scopeId;
}

/**
 * Writes one entitlement doc per grant into users/{uid}/entitlements/{purchaseId}--{grantIndex}.
 * Must be called within a Firestore transaction — uses tx.set() for each grant.
 *
 * Used by both promo redemption and webhook handlers so all payment paths
 * produce identical entitlement docs.
 *
 * @param {object}   tx             - Firestore transaction
 * @param {object}   db             - Firestore instance
 * @param {string}   uid
 * @param {string}   purchaseId     - Internal purchase UUID
 * @param {string}   source         - 'promotion' | 'stripe' | 'zalopay' | ...
 * @param {object[]} grantsSnapshot - Array of grant defs: { capability, scopeType, scopeParam }
 * @param {object}   context        - Scope resolution context, e.g. { profileId, uid }
 * @param {Date}     now
 */
function writeGrants(tx, db, uid, purchaseId, source, grantsSnapshot, context, now, opts = {}) {
  const expiresAt = opts.expiresAt ?? null;
  for (let grantIndex = 0; grantIndex < grantsSnapshot.length; grantIndex++) {
    const grant   = grantsSnapshot[grantIndex];
    const scopeId = resolveScopeId(grant, context);
    const docId   = `${purchaseId}--${grantIndex}`;
    const ref     = db.collection('users').doc(uid).collection('entitlements').doc(docId);
    tx.set(ref, {
      capability:    grant.capability,
      scopeType:     grant.scopeType,
      scopeId,
      source,
      purchaseId,
      grantIndex,
      status:        'active',
      revokedReason: null,
      grantedAt:     now,
      validFrom:     null,
      expiresAt,
    });
  }
}

module.exports = { writeGrants, resolveScopeId };
