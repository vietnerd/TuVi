'use strict';

const crypto = require('node:crypto');

/**
 * Computes the deterministic Firestore document ID for an auth_identity.
 * SHA-256('firebase:' + uid) ensures:
 *   – uniqueness per Firebase UID
 *   – concurrent writes for the same UID resolve to the same document path,
 *     allowing Firestore transactions to serialize them
 *   – the stored ID is not a bare hash of uid (namespace prefix prevents
 *     accidental collision with other SHA-256 uses in the codebase)
 *
 * @param {string} uid  Firebase UID from a verified token
 * @returns {string}    64-char lowercase hex string
 */
function makeIdentityId(uid) {
  return crypto.createHash('sha256').update('firebase:' + uid, 'utf8').digest('hex');
}

// ── Input validation ──────────────────────────────────────────────────────────

function identityError(code) {
  return Object.assign(new Error(code), { code });
}

function validateInput(tokenClaims, now) {
  if (!tokenClaims || typeof tokenClaims.uid !== 'string' || tokenClaims.uid === '') {
    throw identityError('INVALID_CLAIMS_UID');
  }
  // Anonymous Firebase sign-in tokens have no email at all, so the decoded
  // token omits email_verified entirely (not false — absent). Only reject
  // when the claim is present but not a boolean; absent defaults to false
  // at the write sites below.
  if (tokenClaims.email_verified !== undefined && typeof tokenClaims.email_verified !== 'boolean') {
    throw identityError('INVALID_CLAIMS_EMAIL_VERIFIED');
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw identityError('INVALID_NOW');
  }
}

// ── Provisioning ──────────────────────────────────────────────────────────────

/**
 * Atomically provisions or retrieves the application identity for a Firebase user.
 *
 * Atomic, idempotent outcome: regardless of concurrent callers or transaction retries,
 * one app_user and one auth_identity document will exist per Firebase UID.
 * This property relies on Firestore transaction serialization at the document level;
 * the in-memory test double verifies application-logic branches but does not
 * reproduce Firestore's concurrency guarantee — that requires emulator integration
 * tests.
 *
 * UUID generation: candidateId is generated once per call invocation, before
 * runTransaction. The transaction callback captures it in a closure. Every retry
 * of the callback reuses the same UUID. Only the commit that succeeds writes it
 * to Firestore. Losing retries discard it without writing.
 *
 * No side effects (audit events, etc.) inside the transaction callback — those
 * belong in the caller, after the transaction commits.
 *
 * @param {object}   db              Firestore instance
 * @param {object}   tokenClaims     Verified claims from admin.auth().verifyIdToken()
 * @param {Date}     now             Caller-supplied timestamp; not generated internally
 * @param {object}   [opts]
 * @param {Function} [opts.generateId]  UUID factory — inject for deterministic testing
 * @returns {{ app_user_id: string, is_new: boolean }}
 */
async function provisionIdentity(db, tokenClaims, now, opts = {}) {
  validateInput(tokenClaims, now);

  const { uid }     = tokenClaims;
  const generateId  = opts.generateId ?? (() => crypto.randomUUID());
  const candidateId = generateId();           // one UUID per invocation; reused on retry
  const identityId  = makeIdentityId(uid);
  const identityRef = db.collection('auth_identities').doc(identityId);

  return db.runTransaction(async (tx) => {
    const identityDoc = await tx.get(identityRef);

    if (identityDoc.exists) {
      const existing = identityDoc.data();

      // Fail closed: any mismatch on load-bearing fields is a data-integrity
      // violation. Refuse to proceed rather than silently propagate corruption.
      if (existing.provider !== 'firebase') {
        throw identityError('IDENTITY_INVARIANT_VIOLATION');
      }
      if (existing.provider_subject !== uid) {
        throw identityError('IDENTITY_INVARIANT_VIOLATION');
      }
      if (typeof existing.app_user_id !== 'string' || existing.app_user_id === '') {
        throw identityError('IDENTITY_INVARIANT_VIOLATION');
      }

      // Idempotent path. Provider identity invariants stay immutable, but
      // profile fields must be allowed to fill in after an anonymous Firebase
      // user is linked to Google/email. Otherwise the initial null name/avatar
      // becomes permanent even though the upgraded ID token contains them.
      const identityUpdates = {
        updated_at:     now,
        email_verified: tokenClaims.email_verified ?? false,
        provider_email: tokenClaims.email ?? null,
      };
      if (typeof tokenClaims.name === 'string' && tokenClaims.name.trim()) {
        identityUpdates.display_name = tokenClaims.name.trim();
      }
      if (typeof tokenClaims.picture === 'string' && tokenClaims.picture.trim()) {
        identityUpdates.avatar_url = tokenClaims.picture.trim();
      }
      tx.update(identityRef, identityUpdates);

      if (identityUpdates.display_name || identityUpdates.avatar_url) {
        tx.set(db.collection('app_users').doc(existing.app_user_id), {
          ...(identityUpdates.display_name ? { display_name: identityUpdates.display_name } : {}),
          ...(identityUpdates.avatar_url ? { avatar_url: identityUpdates.avatar_url } : {}),
          updated_at: now,
        }, { merge: true });
      }

      return { app_user_id: existing.app_user_id, is_new: false };
    }

    // First-time path: create app_user and auth_identity in the same transaction.
    // Either both docs are committed or neither is — no partial state is possible.
    const appUserRef = db.collection('app_users').doc(candidateId);

    tx.set(appUserRef, {
      app_user_id:    candidateId,
      display_name:   tokenClaims.name    ?? null,
      avatar_url:     tokenClaims.picture ?? null,
      locale:         null,
      timezone:       null,
      account_status: 'active',
      created_at:     now,
      updated_at:     now,
    });

    tx.set(identityRef, {
      identity_id:      identityId,
      provider:         'firebase',
      provider_subject: uid,
      app_user_id:      candidateId,
      provider_email:   tokenClaims.email   ?? null,
      email_verified:   tokenClaims.email_verified ?? false,
      display_name:     tokenClaims.name    ?? null,
      avatar_url:       tokenClaims.picture ?? null,
      created_at:       now,
      updated_at:       now,
    });

    return { app_user_id: candidateId, is_new: true };
  });
}

// ── Non-transactional read ────────────────────────────────────────────────────

/**
 * Returns the auth_identity document data for a Firebase UID, or null if absent.
 *
 * NON-AUTHORITATIVE: this is a point-in-time read outside any transaction.
 * The linking flow (S8) MUST re-read the identity inside its own transaction
 * before making any write decision. This function must not be used as a
 * pre-flight check whose result is trusted across a transaction boundary.
 *
 * @param {object} db
 * @param {string} uid
 * @returns {object|null}
 */
async function getIdentityByUid(db, uid) {
  const ref = db.collection('auth_identities').doc(makeIdentityId(uid));
  const doc = await ref.get();
  return doc.exists ? doc.data() : null;
}

module.exports = { makeIdentityId, provisionIdentity, getIdentityByUid };
