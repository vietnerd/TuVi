'use strict';

/**
 * Factory: creates checkProfileOwnership bound to a Firestore instance.
 *
 * @param {object} db  - Firestore instance with .collection() method
 * @returns {Function} - async (uid, profileId) => boolean
 */
function makeOwnershipChecker(db) {
  /**
   * Returns true if profiles/{profileId} exists under users/{uid}.
   * Returns false if not found — which covers both "doesn't exist" and
   * "belongs to another user", since we only read under the authenticated uid's path.
   *
   * Throws on Firestore errors; callers should catch and return 500.
   */
  return async function checkProfileOwnership(uid, profileId) {
    const snap = await db
      .collection('users').doc(uid)
      .collection('profiles').doc(profileId)
      .get();
    return snap.exists;
  };
}

module.exports = { makeOwnershipChecker };
