'use strict';

/**
 * Factory: creates verifyToken middleware bound to a Firebase Auth instance.
 * Factory pattern allows injecting a mock in unit tests.
 *
 * @param {object} firebaseAuth  - object with verifyIdToken(token) method
 * @returns {Function}           - Express async middleware
 */
function makeVerifyToken(firebaseAuth) {
  return async function verifyToken(req, res, next) {
    const header = req.headers['authorization'] || '';

    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'MISSING_TOKEN' });
    }

    const idToken = header.slice(7).trim();
    if (!idToken) {
      return res.status(401).json({ error: 'MISSING_TOKEN' });
    }

    try {
      const decoded = await firebaseAuth.verifyIdToken(idToken);
      req.auth = { uid: decoded.uid };
      return next();
    } catch (err) {
      const code = err.code || '';
      // Firebase auth errors have codes like 'auth/id-token-expired', 'auth/invalid-id-token', etc.
      const isAuthError = code.startsWith('auth/') || code === 'argument-error';

      if (isAuthError) {
        return res.status(401).json({ error: 'INVALID_TOKEN', code });
      }

      // Unexpected: network failure, Firebase internal error, etc. → 500, not 401
      console.error('[verifyToken] unexpected error:', err);
      return res.status(500).json({ error: 'AUTH_SERVICE_ERROR' });
    }
  };
}

module.exports = { makeVerifyToken };
