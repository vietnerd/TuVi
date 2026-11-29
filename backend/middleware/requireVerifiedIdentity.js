'use strict';

// Gates routes that must be able to identify and contact the paying user
// after the fact. sessionAuth alone only proves "some session cookie is
// valid" — it says nothing about whether the underlying Firebase account is
// still anonymous. Bank-transfer QR checkout in particular captures zero
// payer info anywhere in its own flow (no name/phone/email on the transfer),
// so the Firebase account is the only place that identity can live.
//
// `user.emailVerified` alone is sufficient to gate on: Firebase sets it to
// true automatically for Google Sign-In, and only after the user completes
// Firebase's own email-link verification for password sign-in — so it
// doesn't matter which provider they used, only whether Firebase has
// confirmed the email is real and reachable.
// Trusted federated OAuth providers (Google, Facebook) already verify user
// identity on their own platforms. Facebook accounts may have `emailVerified`
// false or omit email (phone-only Facebook accounts) in Firebase Auth, so we
// treat trusted federated providers as verified while keeping strict
// `emailVerified` enforcement for legacy password accounts and blocking
// anonymous sessions.
const TRUSTED_FEDERATED_PROVIDERS = new Set(['google.com', 'facebook.com']);

function hasTrustedFederatedProvider(user) {
  const list = Array.isArray(user?.providerData) ? user.providerData : [];
  return list.some(p => p && TRUSTED_FEDERATED_PROVIDERS.has(p.providerId));
}

function makeRequireVerifiedIdentityMiddleware(firebaseAuth, errorCode = 'EMAIL_VERIFICATION_REQUIRED') {
  return async function requireVerifiedIdentity(req, res, next) {
    try {
      const user = await firebaseAuth.getUser(req.auth.uid);
      const hasVerifiedEmail = Boolean(user.email && user.emailVerified);
      if (!hasVerifiedEmail && !hasTrustedFederatedProvider(user)) {
        return res.status(403).json({ error: errorCode });
      }
      req.auth.email = user.email || null;
      next();
    } catch (err) {
      if (err.code === 'auth/user-not-found') {
        return res.status(401).json({ error: 'INVALID_SESSION' });
      }
      console.error('[requireVerifiedIdentity]', err.code || err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  };
}

module.exports = { makeRequireVerifiedIdentityMiddleware };
