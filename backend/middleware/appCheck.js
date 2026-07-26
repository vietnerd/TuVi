'use strict';

// Firebase App Check guard for AI-cost routes. The client attaches its App
// Check token (minted by reCAPTCHA v3) as X-Firebase-AppCheck; this verifies
// it with the Admin SDK so scripted/bot traffic that bypasses the real web
// app is refused before any paid AI call.
//
// Rollout is two-phase via APP_CHECK_ENFORCE:
//   - unset/'false' (monitor): missing/invalid tokens are logged but allowed,
//     so deploying the server first can't lock out clients that still run the
//     pre-App-Check frontend (or fail reCAPTCHA silently).
//   - 'true' (enforce): missing/invalid tokens get 401 APP_CHECK_REQUIRED.
//     Flip only after logs show real clients are sending valid tokens.
// Structured JSON log lines (event: 'app_check_missing'|'app_check_invalid'|
// 'app_check_valid') logged on EVERY outcome, in both monitor and enforce
// mode — Cloud Logging can turn these into log-based metrics (filter on
// jsonPayload.event) with no extra dependency. Before this, missing/invalid
// were only logged in monitor mode, and valid tokens were never logged at
// all, so there was no way to see traffic composition (real users sending
// good tokens vs. none at all) ahead of flipping APP_CHECK_ENFORCE.
function makeAppCheckMiddleware(appCheck, { enforce = false, log = console } = {}) {
  return async function appCheckGuard(req, res, next) {
    const token = req.get('X-Firebase-AppCheck');
    const route = req.originalUrl.split('?')[0];

    if (!token) {
      log.warn(JSON.stringify({ event: 'app_check_missing', route, method: req.method, enforce }));
      if (enforce) return res.status(401).json({ error: 'APP_CHECK_REQUIRED' });
      return next();
    }

    try {
      await appCheck.verifyToken(token);
      log.info(JSON.stringify({ event: 'app_check_valid', route, method: req.method }));
      return next();
    } catch (err) {
      log.warn(JSON.stringify({ event: 'app_check_invalid', route, method: req.method, reason: err.code || err.message, enforce }));
      if (enforce) return res.status(401).json({ error: 'APP_CHECK_REQUIRED' });
      return next();
    }
  };
}

module.exports = { makeAppCheckMiddleware };
