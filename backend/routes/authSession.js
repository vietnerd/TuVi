'use strict';

const express = require('express');
const { resolveLifetime, createSession, revokeSession, rotateSession } = require('../services/sessionService');
const { provisionIdentity } = require('../services/authIdentityService');
const { extractSessionCookie } = require('../middleware/sessionAuth');

// ── Constants ─────────────────────────────────────────────────────────────────

const ALLOWED_REQUEST_HEADERS   = new Set(['content-type']);
const ALLOWED_PREFLIGHT_METHODS = new Set(['POST', 'DELETE']);
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

// ── parseAllowedOrigins ────────────────────────────────────────────────────────

function parseAllowedOrigins(rawEnvVar, { nodeEnv = process.env.NODE_ENV } = {}) {
  if (!rawEnvVar || rawEnvVar.trim() === '') {
    throw new Error(
      'ALLOWED_ORIGINS is not set or empty. ' +
      'Provide a comma-separated list of canonical origins (e.g. https://tuviai.net).'
    );
  }

  const seen   = new Set();
  const result = new Set();

  for (const entry of rawEnvVar.split(',').map(s => s.trim()).filter(Boolean)) {
    // 1. URL parse
    let parsed;
    try {
      parsed = new URL(entry);
    } catch (_) {
      throw new Error(`ALLOWED_ORIGINS: "${entry}" is not a valid URL`);
    }

    // 2. Credentials — checked before canonical form so errors classify correctly
    if (parsed.username !== '' || parsed.password !== '') {
      throw new Error(`ALLOWED_ORIGINS: "${entry}" contains credentials (user:password in URL)`);
    }

    // 3. Canonical form (scheme + host + optional port, no path/query/hash)
    if (entry !== parsed.origin) {
      throw new Error(
        `ALLOWED_ORIGINS: "${entry}" is not canonical — expected "${parsed.origin}"`
      );
    }

    // 4. Null-origin guard
    if (parsed.origin === 'null') {
      throw new Error(`ALLOWED_ORIGINS: "${entry}" resolves to null origin`);
    }

    // 5. Duplicate detection
    if (seen.has(entry)) {
      throw new Error(`ALLOWED_ORIGINS: duplicate entry "${entry}"`);
    }
    seen.add(entry);

    // 6. Port 0 — not a valid listening port
    if (parsed.port === '0') {
      throw new Error(`ALLOWED_ORIGINS: "${entry}" — port 0 is not a valid listening port`);
    }

    // 7. Protocol and loopback policy
    const isLoopback = LOOPBACK_HOSTS.includes(parsed.hostname);

    if (parsed.protocol === 'https:') {
      // HTTPS accepted in any environment
    } else if (parsed.protocol === 'http:') {
      if (!isLoopback) {
        throw new Error(
          `ALLOWED_ORIGINS: "${entry}" — HTTP is only permitted for loopback origins ` +
          `(localhost, 127.0.0.1, [::1])`
        );
      }
      if (nodeEnv === 'production') {
        throw new Error(
          `ALLOWED_ORIGINS: "${entry}" — production requires HTTPS for all origins, ` +
          `including loopback`
        );
      }
    } else {
      throw new Error(
        `ALLOWED_ORIGINS: "${entry}" — unsupported protocol "${parsed.protocol}"`
      );
    }

    result.add(entry);
  }

  return result;
}

// ── makeAuthSessionGate ────────────────────────────────────────────────────────

function makeAuthSessionGate(allowedOrigins) {
  return function authSessionGate(req, res, next) {
    const origin = req.headers['origin'];

    // Step A: Origin gate — applies to ALL methods
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return res.status(403).json({ error: 'ORIGIN_REJECTED' });
    }

    // Step B: OPTIONS — handle when ACRM is present (preflight-like); otherwise pass through.
    // Absent-origin policy: ACRM alone is sufficient to trigger handling (no Origin required).
    // CORS response headers are set only when Origin is present.
    if (req.method === 'OPTIONS') {
      const acrm = req.headers['access-control-request-method'];

      if (acrm !== undefined) {
        // Validate requested method
        if (!ALLOWED_PREFLIGHT_METHODS.has(acrm.trim().toUpperCase())) {
          return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
        }

        // Validate requested headers
        const acrh = req.headers['access-control-request-headers'] ?? '';
        for (const h of acrh.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) {
          if (!ALLOWED_REQUEST_HEADERS.has(h)) {
            return res.status(403).json({ error: 'HEADER_NOT_ALLOWED' });
          }
        }

        // Set CORS response headers only when Origin is present
        if (origin !== undefined) {
          res.setHeader('Access-Control-Allow-Origin',  origin);
          res.setHeader('Vary',                         'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
          res.setHeader('Access-Control-Max-Age',       '86400');
        }

        return res.status(204).end();
      }

      // OPTIONS without ACRM: not a preflight — pass to global cors()
      return next();
    }

    // Step C: Non-OPTIONS — set specific-origin CORS header if origin is present, then mark handled
    if (origin !== undefined) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    req._authSessionCorsHandled = true;
    next();
  };
}

// ── resolveRevokeTimeout ───────────────────────────────────────────────────────

function resolveRevokeTimeout(opts) {
  const v = opts.revokeTimeoutMs ?? 2000;
  if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0) {
    throw new Error('revokeTimeoutMs must be a finite positive integer');
  }
  return v;
}

function resolveCookieSecure(opts, req) {
  if (typeof opts.cookieSecure === 'function') return Boolean(opts.cookieSecure(req));
  if (typeof opts.cookieSecure === 'boolean') return opts.cookieSecure;
  return true;
}

// ── makeRouter ─────────────────────────────────────────────────────────────────

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const _getNow            = opts.getNow ?? (() => new Date());
  const _provisionIdentity = opts.provisionIdentity
    ?? ((d, claims, now, o) => provisionIdentity(d, claims, now, o));
  const _createSession     = opts.createSession
    ?? ((d, claims, o) => createSession(d, claims, o));
  const _revokeSession     = opts.revokeSession
    ?? ((d, token, o) => revokeSession(d, token, o));
  const _rotateSession     = opts.rotateSession
    ?? ((d, token, claims, o) => rotateSession(d, token, claims, o));

  const router = express.Router();

  // ── POST /auth/session (login) ────────────────────────────────────────────

  router.post('/auth/session', async (req, res) => {
    // Step 0: Content-Type gate
    const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (mediaType !== 'application/json') {
      return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
    }

    // Step 1: Input validation
    const { idToken } = req.body ?? {};
    if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
      return res.status(400).json({ error: 'MISSING_ID_TOKEN' });
    }

    // Step 2: Clock + lifetime + revoke timeout (all guarded — sync throws → 500)
    let now, sessionLifetimeMs, revokeTimeoutMs;
    try {
      now               = _getNow();
      sessionLifetimeMs = resolveLifetime(opts);
      revokeTimeoutMs   = resolveRevokeTimeout(opts);
    } catch (_) {
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }

    // Step 3: Firebase token verification (checkRevoked=true)
    let tokenClaims;
    try {
      tokenClaims = await firebaseAuth.verifyIdToken(idToken, true);
    } catch (_) {
      return res.status(401).json({ error: 'INVALID_ID_TOKEN' });
    }

    // Step 4: Identity provisioning
    let app_user_id, is_new;
    try {
      ({ app_user_id, is_new } = await _provisionIdentity(db, tokenClaims, now, opts));
    } catch (e) {
      console.error('[auth/session] PROVISIONING_ERROR:', e.code || e.message);
      return res.status(500).json({ error: 'PROVISIONING_ERROR' });
    }

    // Step 5: Session creation
    let rawToken;
    try {
      ({ rawToken } = await _createSession(db, {
        firebase_uid: tokenClaims.uid,
        app_user_id,
        ip:        null,
        userAgent: req.headers['user-agent'] ?? null,
        now,
      }, { ...opts, sessionLifetimeMs }));
    } catch (_) {
      return res.status(500).json({ error: 'SESSION_CREATE_ERROR' });
    }

    // Step 6: Set session cookie
    try {
      res.cookie('__session', rawToken, {
        httpOnly: true,
        secure:   resolveCookieSecure(opts, req),
        sameSite: 'strict',
        path:     '/',
        maxAge:   sessionLifetimeMs,
      });
    } catch (_) {
      // Session committed to Firestore; cookie write failed.
      // Best-effort revoke with bounded, cleared timeout.
      // INVARIANT: rawToken MUST NOT appear in any log, console.*, or error message.
      let timer;
      const timeoutP = new Promise(resolve => { timer = setTimeout(resolve, revokeTimeoutMs); });
      try {
        await Promise.race([
          Promise.resolve()
            .then(() => _revokeSession(db, rawToken, { reason: 'security', now, ...opts }))
            .finally(() => clearTimeout(timer)),
          timeoutP,
        ]);
      } catch (_) { /* absorbed */ }
      return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
    }

    return res.status(200).json({ is_new, app_user_id });
  });

  // ── DELETE /auth/session (logout) ─────────────────────────────────────────

  router.delete('/auth/session', async (req, res) => {
    const { value: rawCookie, duplicate } = extractSessionCookie(req.headers.cookie);
    if (duplicate) return res.status(401).json({ error: 'INVALID_SESSION_COOKIE' });
    if (!rawCookie) return res.status(401).json({ error: 'MISSING_SESSION' });

    const now = _getNow();

    try {
      await _revokeSession(db, rawCookie, { reason: 'logout', now, ...opts });
    } catch (err) {
      if (err.code === 'not-found' || err.code === 5) {
        // Session already unreachable — idempotent success
      } else {
        return res.status(500).json({ error: 'REVOKE_ERROR' });
      }
    }

    res.clearCookie('__session', {
      httpOnly: true,
      secure: resolveCookieSecure(opts, req),
      sameSite: 'strict',
      path: '/',
    });
    return res.status(200).json({ revoked: true });
  });

  // ── POST /auth/session/rotate ─────────────────────────────────────────────

  router.post('/auth/session/rotate', async (req, res) => {
    const { value: rawCookie, duplicate } = extractSessionCookie(req.headers.cookie);
    if (duplicate) return res.status(401).json({ error: 'INVALID_SESSION_COOKIE' });
    if (!rawCookie) return res.status(401).json({ error: 'MISSING_SESSION' });

    // Step 1: Config resolution
    let now, sessionLifetimeMs, revokeTimeoutMs;
    try {
      now               = _getNow();
      sessionLifetimeMs = resolveLifetime(opts);
      revokeTimeoutMs   = resolveRevokeTimeout(opts);
    } catch (_) {
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }

    // Step 2: Atomic rotation (validates old session + creates new in one Firestore transaction)
    let newRawToken;
    try {
      ({ rawToken: newRawToken } = await _rotateSession(
        db,
        rawCookie,
        { ip: null, userAgent: req.headers['user-agent'] ?? null, now },
        { ...opts, sessionLifetimeMs },
      ));
    } catch (err) {
      if (err.code === 'INVALID_SESSION' ||
          err.code === 'SESSION_REVOKED'  ||
          err.code === 'SESSION_EXPIRED') {
        return res.status(401).json({ error: err.code });
      }
      return res.status(500).json({ error: 'ROTATION_ERROR' });
    }

    // Step 3: Replace session cookie
    try {
      res.cookie('__session', newRawToken, {
        httpOnly: true,
        secure:   resolveCookieSecure(opts, req),
        sameSite: 'strict',
        path:     '/',
        maxAge:   sessionLifetimeMs,
      });
    } catch (_) {
      // New session committed to Firestore; cookie write failed.
      // Best-effort revoke of the new session with bounded, cleared timeout.
      // INVARIANT: newRawToken MUST NOT appear in any log, console.*, or error message.
      let timer;
      const timeoutP = new Promise(resolve => { timer = setTimeout(resolve, revokeTimeoutMs); });
      try {
        await Promise.race([
          Promise.resolve()
            .then(() => _revokeSession(db, newRawToken, { reason: 'security', now, ...opts }))
            .finally(() => clearTimeout(timer)),
          timeoutP,
        ]);
      } catch (_) { /* absorbed */ }
      return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
    }

    return res.status(200).json({ rotated: true });
  });

  return router;
}

module.exports = { makeRouter, makeAuthSessionGate, parseAllowedOrigins };
