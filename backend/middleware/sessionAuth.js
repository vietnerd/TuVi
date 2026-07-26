'use strict';

const {
  getSession:   _defaultGetSession,
  touchSession: _defaultTouchSession,
} = require('../services/sessionService');

const KNOWN_CODES = new Set([
  'INVALID_SESSION',
  'SESSION_REVOKED',
  'SESSION_EXPIRED',
  'INVALID_RAW_TOKEN',
]);

// Returns { value: string|undefined, duplicate: boolean }
// Parses at first '=' per cookie; exact name match; value not URL-decoded;
// whitespace-only value treated as absent; duplicate __session → duplicate:true.
function extractSessionCookie(cookieHeader) {
  if (!cookieHeader) return { value: undefined, duplicate: false };
  let count = 0;
  let found;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    const eqIdx  = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const name  = trimmed.slice(0, eqIdx);
    const value = trimmed.slice(eqIdx + 1).trim();
    if (name === '__session') {
      count++;
      if (count === 1) found = value || undefined;
    }
  }
  return { value: found, duplicate: count > 1 };
}

function makeSessionAuthMiddleware(db, opts = {}) {
  const _getSession   = opts.getSession   ?? _defaultGetSession;
  const _touchSession = opts.touchSession ?? _defaultTouchSession;
  const _getNow       = opts.getNow       ?? (() => new Date());

  return async function sessionAuthMiddleware(req, res, next) {
    const { value: rawCookie, duplicate } = extractSessionCookie(req.headers.cookie);

    if (duplicate) {
      return res.status(401).json({ error: 'INVALID_SESSION_COOKIE' });
    }

    if (!rawCookie) {
      return res.status(401).json({ error: 'MISSING_SESSION' });
    }

    let session;
    let now;
    try {
      now     = _getNow();
      session = await _getSession(db, rawCookie, now, opts);

      // Fail closed: corrupt session data must not reach req.auth
      const { firebase_uid, app_user_id, session_id } = session;
      if (typeof firebase_uid !== 'string' || !firebase_uid ||
          typeof app_user_id  !== 'string' || !app_user_id  ||
          typeof session_id   !== 'string' || !session_id) {
        return res.status(500).json({ error: 'SESSION_DATA_INVALID' });
      }
    } catch (err) {
      if (KNOWN_CODES.has(err.code)) {
        return res.status(401).json({ error: err.code });
      }
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }

    req.auth = {
      uid:         session.firebase_uid,   // preserves req.auth.uid for all existing routes
      app_user_id: session.app_user_id,
      session_id:  session.session_id,
    };

    // Audit update — detached Promise catches both synchronous throws and async rejections
    Promise.resolve()
      .then(() => _touchSession(db, rawCookie, now, opts))
      .catch(() => {});

    next();
  };
}

module.exports = { makeSessionAuthMiddleware, extractSessionCookie };
