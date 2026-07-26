'use strict';

// makeRateLimiter (in-memory fixed-window limiter) was removed 2026-07-16 —
// every caller migrated to middleware/distributedRateLimit.js because this
// service scales to maxScale=20 on Cloud Run, and per-instance memory only
// bounds each instance independently (an attacker spread across instances saw
// up to ~20x the configured ceiling). clientIp() is still used directly by
// server.js for keying distributed limiters.

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || '';
}

module.exports = { clientIp };
