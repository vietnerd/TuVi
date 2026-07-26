'use strict';

// This check deliberately re-reads the Firebase user on every admin request.
// The application session proves identity, while this middleware proves the
// account still has the operator claim. Revoking isAdmin therefore takes
// effect without waiting for an ID token or app session to expire.
function makeRequireAdminMiddleware(firebaseAuth) {
  return async function requireAdmin(req, res, next) {
    try {
      const user = await firebaseAuth.getUser(req.auth.uid);

      if (user.disabled) {
        return res.status(403).json({ error: 'ADMIN_ACCOUNT_DISABLED' });
      }
      if (!user.customClaims || user.customClaims.isAdmin !== true) {
        return res.status(403).json({ error: 'ADMIN_REQUIRED' });
      }

      req.adminUser = user;
      return next();
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(401).json({ error: 'INVALID_SESSION' });
      }
      console.error('[requireAdmin]', err && (err.code || err.message));
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  };
}

module.exports = { makeRequireAdminMiddleware };
