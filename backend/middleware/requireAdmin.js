'use strict';

// This check deliberately re-reads the Firebase user on every admin request.
// The application session proves identity, while this middleware proves the
// account still has the operator claim. Revoking isAdmin/isSuperAdmin therefore
// takes effect without waiting for an ID token or app session to expire.
function hasAdminClaim(user) {
  const claims = user && user.customClaims;
  return Boolean(claims && (claims.isAdmin === true || claims.isSuperAdmin === true));
}

function hasSuperAdminClaim(user) {
  const claims = user && user.customClaims;
  return Boolean(claims && claims.isSuperAdmin === true);
}

function makeRequireAdminMiddleware(firebaseAuth) {
  return async function requireAdmin(req, res, next) {
    try {
      const user = await firebaseAuth.getUser(req.auth.uid);

      if (user.disabled) {
        return res.status(403).json({ error: 'ADMIN_ACCOUNT_DISABLED' });
      }
      if (!hasAdminClaim(user)) {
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

function makeRequireSuperAdminMiddleware(firebaseAuth) {
  return async function requireSuperAdmin(req, res, next) {
    try {
      const user = req.adminUser || await firebaseAuth.getUser(req.auth.uid);
      if (user.disabled) {
        return res.status(403).json({ error: 'ADMIN_ACCOUNT_DISABLED' });
      }
      if (!hasSuperAdminClaim(user)) {
        return res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED' });
      }
      req.adminUser = user;
      return next();
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(401).json({ error: 'INVALID_SESSION' });
      }
      console.error('[requireSuperAdmin]', err && (err.code || err.message));
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  };
}

module.exports = {
  makeRequireAdminMiddleware,
  makeRequireSuperAdminMiddleware,
  hasAdminClaim,
  hasSuperAdminClaim,
};
