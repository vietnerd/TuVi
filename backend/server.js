require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');
const admin = require('firebase-admin');
const Stripe = require('stripe');
const axios = require('axios');
const { generateTenMinuteReadingAudio, synthesizeReadingAudio } = require('./ttsService');
const { getOrGenerateTtsAudio } = require('./services/ttsCacheService');
const { analyzeVisionImage } = require('./visionService');
const { assessImageQuality } = require('./services/opencvService');
const { callDeepSeekAPI, callDeepSeekForCompatibility, callDeepSeekForQuestion, callDeepSeekForPreviews, callDeepSeekForReadingBundle, callDeepSeekForIChing } = require('./deepseekService');
const { makeRouter: makeFreeAnswerRouter }   = require('./routes/freeAnswer');
const { makeRouter: makePaidAnswerRouter }   = require('./routes/paidAnswer');
const { makeRouter: makePromoCheckoutRouter } = require('./routes/promoCheckout');
const { makeRouter: makeCheckoutRouter } = require('./routes/checkout');
const { makeRouter: makeStripeSubscriptionCheckoutRouter } = require('./routes/stripeSubscriptionCheckout');
const { makeRouter: makeBankQrCheckoutRouter } = require('./routes/bankQrCheckout');
const { makeRouter: makeIChingRouter } = require('./routes/iching');
const { makeRouter: makePhongThuyAnalyzeRouter } = require('./routes/phongThuyAnalyze');
const { makeRouter: makeTuviProfilesRouter } = require('./routes/tuviProfiles');
const { makeRouter: makeFengShuiProfilesRouter } = require('./routes/fengShuiProfiles');
const { makeRouter: makeSubscriptionStatusRouter } = require('./routes/subscriptionStatus');
const { makeRouter: makeInternalTriggersRouter } = require('./routes/internalTriggers');
const { makeRouter: makeEmailVerificationRouter } = require('./routes/emailVerification');
const { makeRouter: makePasswordResetRouter } = require('./routes/passwordReset');
const { makeRouter: makeEmailPreferencesRouter } = require('./routes/emailPreferences');
const { makeRouter: makeAdminRouter } = require('./routes/admin');
const { makeTrafficTracker } = require('./services/trafficService');
const {
  makeRouter:          makeAuthSessionRouter,
  makeAuthSessionGate,
  parseAllowedOrigins,
} = require('./routes/authSession');
const { makeSessionAuthMiddleware } = require('./middleware/sessionAuth');
const { clientIp } = require('./middleware/rateLimit');
const { makeDistributedRateLimiter } = require('./middleware/distributedRateLimit');
const { makeAppCheckMiddleware } = require('./middleware/appCheck');
const { makeRequireVerifiedIdentityMiddleware } = require('./middleware/requireVerifiedIdentity');
const { hashIp } = require('./services/sessionService');
const { handleStripeEvent, handleStripeInvoicePaid, handleStripeSubscriptionUpdated, handleStripeSubscriptionDeleted, handleZaloPayCallback, handleSePayCallback } = require('./services/webhookHandlers');
const { getAlmanacForDate } = require('./almanacService');
const { analyzeCompatibility } = require('./compatibilityService');
const { astro, util } = require('iztro');
const { analyzeLandGeometry } = require('./landGeometryService');
const { callDeepSeekLand, DIRECTION_MEANINGS } = require('./landDeepSeekService');
const { callDeepSeekHouse, headingToDirection, DIRECTION_INFO } = require('./housePhongThuService');

// Gemini AI (optional — for /explore/ per-palace readings)
let geminiAI = null;
try {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    const { GoogleGenAI } = require('@google/genai');
    geminiAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
} catch (_) { /* @google/genai not installed — fallback only */ }

const app = express();

// Cloud Run terminates external TLS/HTTP at Google's front-end and forwards
// exactly one hop to this container, appending the real client address as
// the first entry in X-Forwarded-For. `1` tells Express to trust that one
// hop and derive req.ip from it — not `true` (which would trust the whole
// forwarded chain, letting a client spoof its own apparent IP by sending its
// own X-Forwarded-For). Correct only as long as every deployment target puts
// exactly one trusted proxy in front of this process; re-verify this number
// if the deployment topology (load balancer, CDN, etc.) ever changes.
app.set('trust proxy', 1);

// ── Auth-session gate: origin enforcement and CORS preflight for /api/auth/session
// Must be registered before the cors() wrapper so the gate, not cors(), controls
// the response for this path. Firebase init is not yet available here; the gate
// needs no db dependency.
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
app.use('/api/auth/session', makeAuthSessionGate(ALLOWED_ORIGINS));

// Global cors() wrapper: skip if the gate already handled CORS for this request.
// corsMiddleware is instantiated once, not per-request. Restricted to
// ALLOWED_ORIGINS (same allowlist as the auth-session gate above) — a bare
// cors() with no options reflects Access-Control-Allow-Origin for ANY origin,
// letting another website's browser JS call these paid AI APIs directly.
// Requests with no Origin header (curl/server-to-server/same-origin page
// loads) are unaffected either way — this only constrains browser fetch/XHR
// from a different origin, not scripted/curl abuse (that's what sessionAuth,
// appCheckGuard, and rate limiting below are for).
const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
});
app.use((req, res, next) => {
  if (req._authSessionCorsHandled) return next();
  return corsMiddleware(req, res, next);
});

// Content-Security-Policy — defense-in-depth for if the DOMPurify sanitizer
// on AI markdown content (frontend/*/index.html, FullReadingPanel.tsx) is
// ever bypassed. Applied globally (cheap no-op on JSON API responses) rather
// than per-static-route so it can't accidentally miss a page served via
// res.sendFile (landing, /phongthuynha/, /explore/) that express.static's
// setHeaders hook below wouldn't touch.
//
// IMPORTANT LIMITATION: every frontend here is plain HTML/JS with React
// loaded via @babel/standalone (no build step) — JSX is compiled client-side,
// which requires 'unsafe-eval', and the app's own logic lives in inline
// <script> blocks, which requires 'unsafe-inline' for script-src. Removing
// either would break every page. That means this CSP does NOT block inline
// <script>/onerror= execution if a sanitizer bypass ever got one into the
// DOM — the sanitizer itself remains the real defense for that. What this
// CSP DOES add: object-src/base-uri/form-action/frame-ancestors lockdown,
// and a script-src origin allowlist (blocks loading a THIRD-PARTY <script
// src="https://attacker.example/x.js"> even if one slipped past the
// sanitizer, since src= URLs are still checked against the allowlist).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net https://www.gstatic.com https://cdn.tailwindcss.com https://cdnjs.cloudflare.com https://apis.google.com https://www.google.com https://js.stripe.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.tailwindcss.com https://unpkg.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' https://fonts.gstatic.com data:",
  "connect-src 'self' https://*.googleapis.com https://*.stripe.com https://qr.sepay.vn https://nominatim.openstreetmap.org https://server.arcgisonline.com https://*.basemaps.cartocdn.com wss://*.firebaseio.com",
  // Firebase Auth creates a hidden helper iframe on the configured
  // authDomain. Keep the default firebaseapp.com fallback and explicitly
  // allow the production custom auth domain; otherwise Google popup auth
  // spins/closes before the account chooser can communicate with the opener.
  "frame-src https://www.google.com https://*.firebaseapp.com https://auth.tuviai.net https://*.stripe.com https://www.facebook.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  // Additional security headers — defense-in-depth alongside CSP.
  // Strict-Transport-Security: Cloud Run terminates TLS, but the header
  // ensures browsers remember to use HTTPS even if a plain-HTTP link leaks.
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Traffic analytics hook — wired right after Firebase/Firestore init below so
// every static page view (/, /app/, /iching/, /phongthuy/, /explore/) and API
// hit is counted without blocking responses.
let trafficMiddleware = (_req, _res, next) => next();
app.use((req, res, next) => trafficMiddleware(req, res, next));

// HTML must always revalidate: every frontend here is a single self-contained
// index.html (inline JSX calling versionless API routes), so a stale cached
// page keeps calling endpoints that no longer exist after a deploy — seen
// live 2026-07-15 as a browser-cached pre-pivot /app calling the retired
// /api/reading/generate and showing its old error screen. no-cache still
// allows 304s via ETag, so repeat visits stay cheap.
const staticNoCacheHtml = {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
};
app.use('/output', express.static(path.join(__dirname, 'public', 'output')));
app.use('/app', express.static(path.join(__dirname, '..', 'frontend', 'public'), staticNoCacheHtml));
app.use('/admin', express.static(path.join(__dirname, '..', 'frontend', 'admin'), staticNoCacheHtml));
app.get('/admin', (_, res) => res.redirect('/admin/'));
const exploreDist = path.join(__dirname, '..', 'frontend', 'website', 'dist');
// Assets only — no automatic index or directory redirect (those cause 302 loops)
app.use('/explore', express.static(exploreDist, { index: false, redirect: false, ...staticNoCacheHtml }));
// Explicit entry point — guard req.path because Express (strict routing off)
// matches '/explore/' against app.get('/explore'), which caused a 301 loop.
app.get('/explore', (req, res, next) => {
  if (!req.path.endsWith('/')) return res.redirect(301, '/explore/');
  return next();
});
app.get('/explore/', (_, res) => res.sendFile(path.join(exploreDist, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
// SPA fallback — Express 5 wildcard syntax
app.get('/explore/{*path}', (_, res) => res.sendFile(path.join(exploreDist, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
app.use('/phongthuy', express.static(path.join(__dirname, '..', 'frontend', 'phongthuy'), staticNoCacheHtml));
app.get('/phongthuy', (_, res) => res.redirect('/phongthuy/'));
app.use('/phongthuynha', express.static(path.join(__dirname, '..', 'frontend', 'phongthuynha'), staticNoCacheHtml));
app.get('/phongthuynha', (_, res) => res.redirect('/phongthuynha/'));
app.use('/iching', express.static(path.join(__dirname, '..', 'frontend', 'iching'), staticNoCacheHtml));
app.get('/iching', (_, res) => res.redirect('/iching/'));
const legalRoot = path.join(__dirname, '..', 'frontend', 'legal');
for (const page of ['terms', 'privacy', 'unsubscribe', 'forgot-password', 'verify-email']) {
  app.use(`/${page}`, express.static(path.join(legalRoot, page), staticNoCacheHtml));
  app.get(`/${page}`, (_, res) => res.redirect(`/${page}/`));
}
app.use('/legal-assets', express.static(legalRoot, staticNoCacheHtml));
// Promo codes belong to the payment card only. Keep legacy /discount links
// from exposing a separate pre-checkout code-entry screen.
app.get(['/discount', '/discount/'], (_, res) => res.redirect('/app/'));
app.get('/phongthuynha/', (_, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'phongthuynha', 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));

app.get('/', (_, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'landing', 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
app.get('/app', (_, res) => res.redirect('/app/'));

if (admin.apps.length === 0) {
  // K_SERVICE is auto-set by Cloud Run — use ADC (no JSON needed)
  // Locally: use service account JSON file
  const credential = process.env.K_SERVICE
    ? admin.credential.applicationDefault()
    : admin.credential.cert(require('../tu-vi-phong-thuy-ee994-firebase-adminsdk-fbsvc-5a075044db.json'));
  admin.initializeApp({ credential, storageBucket: process.env.FIREBASE_STORAGE_BUCKET });
}
const db = admin.firestore();
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const sessionAuth = makeSessionAuthMiddleware(db);

// Lightweight buffered traffic tracker — records page views, API hits, device
// split, and hourly volume to `traffic_daily/{YYYY-MM-DD}` for /admin/ traffic view.
const trafficTracker = makeTrafficTracker(db);
trafficMiddleware = trafficTracker.middleware;
process.on('SIGTERM', () => { trafficTracker.flush().finally(() => process.exit(0)); });

// App Check guard for AI-cost routes (previews, free/paid answers, vision,
// iching, compatibility). Monitor mode until APP_CHECK_ENFORCE=true — see
// middleware/appCheck.js.
const appCheckGuard = makeAppCheckMiddleware(admin.appCheck(), {
  enforce: process.env.APP_CHECK_ENFORCE === 'true',
});

// /explore/ (frontend/website) has NO App Check client integration at all —
// no firebase-app-check SDK loaded, no activation call — and its product role
// is still undecided (see CLAUDE.md). Flipping the global APP_CHECK_ENFORCE
// flag must never 401 every real /explore/ visitor just because that page
// can't send a token; this instance is deliberately always monitor-only,
// decoupled from the env var, until /explore/ gets real App Check support.
const exploreAppCheckGuard = makeAppCheckMiddleware(admin.appCheck(), { enforce: false });

// The free-question tier's real anti-farming gate: requires a verified
// Google/email identity (not just an anonymous session) before the one free
// answer is generated. IP/account claim tracking (below) is defense in depth
// once a real identity is behind every claim — on its own it isn't, since an
// IP-only limit both blocks unrelated users sharing a carrier-grade NAT/IP
// and does nothing to stop one person opening many incognito windows.
const requireVerifiedIdentityForFreeAnswer = makeRequireVerifiedIdentityMiddleware(admin.auth());

// Legacy pre-pivot bypass routes (redeem-code grants free premium via hardcoded
// codes; reading/generate calls DeepSeek with no entitlement check at all).
// Off by default everywhere; only usable when explicitly enabled for local/dev testing.
function requireLegacyTestRoutes(req, res, next) {
  if (process.env.ENABLE_LEGACY_TEST_ROUTES !== 'true') {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  next();
}

app.post('/api/webhooks/stripe', bodyParser.raw({ type: 'application/json' }), async (req, res) => {
  try {
    if (!stripe) return res.status(503).send('Stripe not configured');
    const sig = req.headers['stripe-signature'];
    const event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    if (event.type === 'checkout.session.completed') {
      // A webhook only ever completes a purchase that already exists as
      // 'pending' (createPendingPurchase, from the real checkout routes) —
      // handled:false means no such purchase, which must grant nothing, not
      // fall back to the pre-pivot orchestrator (that bypassed session/
      // ownership/product-catalog checks entirely and is now retired
      // alongside the legacy /api/payment/* routes it powered).
      const { handled } = await handleStripeEvent(db, event);
      if (!handled) console.warn('[webhooks/stripe] checkout.session.completed with no matching pending purchase — ignored');
    } else if (event.type === 'invoice.paid') {
      await handleStripeInvoicePaid(db, event);
    } else if (event.type === 'customer.subscription.updated') {
      await handleStripeSubscriptionUpdated(db, event);
    } else if (event.type === 'customer.subscription.deleted') {
      await handleStripeSubscriptionDeleted(db, event);
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[webhooks/stripe] verification/handler error:', err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});

app.use(bodyParser.json({ limit: '10mb' }));

function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

app.post('/api/webhooks/zalopay', async (req, res) => {
  const result = {};
  try {
    const macKey = process.env.ZALOPAY_MAC_KEY;
    if (!macKey) {
      return res.status(503).json({ return_code: -1, return_message: 'zalopay not configured' });
    }
    const rawData = req.body && req.body.data;
    const providedMac = req.body && req.body.mac;
    if (typeof rawData !== 'string' || typeof providedMac !== 'string') {
      return res.status(400).json({ return_code: -1, return_message: 'invalid payload' });
    }
    const mac = crypto.createHmac('sha256', macKey).update(rawData).digest('hex');
    if (!timingSafeStringEqual(providedMac.toLowerCase(), mac.toLowerCase())) {
      return res.json({ return_code: -1, return_message: 'mac not match' });
    }
    const dataJson = JSON.parse(rawData);
    const { handled } = await handleZaloPayCallback(db, dataJson);
    // Same principle as the Stripe webhook above — no matching pending
    // purchase must grant nothing, not fall back to the retired orchestrator.
    if (!handled) console.warn('[webhooks/zalopay] callback with no matching pending purchase — ignored');
    return res.json({ return_code: 1, return_message: 'success' });
  } catch (err) {
    result.return_code = 2; result.return_message = err.message; return res.json(result);
  }
});

app.post('/api/webhooks/sepay', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const apiKey = process.env.SEPAY_API_KEY;
    const expected = apiKey ? `Apikey ${apiKey}` : '';
    if (!apiKey || !timingSafeStringEqual(authHeader, expected)) {
      return res.status(401).json({ success: false });
    }
    await handleSePayCallback(db, req.body);
    return res.json({ success: true });
  } catch (err) {
    console.error('[webhooks/sepay]', err);
    return res.status(500).json({ success: false });
  }
});

// Public Firebase Web App config (not secret — same values ship in every Firebase web app).
// Frontend fetches this once at load to call firebase.initializeApp() before signInAnonymously().
app.get('/api/config/firebase', (req, res) => {
  const {
    FIREBASE_WEB_API_KEY, FIREBASE_WEB_AUTH_DOMAIN, FIREBASE_WEB_PROJECT_ID, FIREBASE_WEB_APP_ID,
    FIREBASE_WEB_MESSAGING_SENDER_ID, FIREBASE_STORAGE_BUCKET,
  } = process.env;
  if (!FIREBASE_WEB_API_KEY || !FIREBASE_WEB_AUTH_DOMAIN || !FIREBASE_WEB_PROJECT_ID || !FIREBASE_WEB_APP_ID) {
    return res.status(503).json({ error: 'FIREBASE_WEB_CONFIG_NOT_SET' });
  }
  res.json({
    apiKey: FIREBASE_WEB_API_KEY,
    authDomain: FIREBASE_WEB_AUTH_DOMAIN,
    projectId: FIREBASE_WEB_PROJECT_ID,
    appId: FIREBASE_WEB_APP_ID,
    // Optional — not required for Auth to work, included if set so the frontend
    // config object matches Console's copy-paste snippet exactly.
    ...(FIREBASE_WEB_MESSAGING_SENDER_ID ? { messagingSenderId: FIREBASE_WEB_MESSAGING_SENDER_ID } : {}),
    ...(FIREBASE_STORAGE_BUCKET ? { storageBucket: FIREBASE_STORAGE_BUCKET } : {}),
    // Present only when App Check is configured — the client activates
    // App Check (reCAPTCHA v3) iff this key is served.
    ...(process.env.APP_CHECK_SITE_KEY ? { appCheckSiteKey: process.env.APP_CHECK_SITE_KEY } : {}),
  });
});

// Stripe publishable keys are designed to be sent to browsers. The secret key
// remains server-only; Embedded Checkout uses this public key plus a short-lived
// client_secret returned by the authenticated checkout-session route.
app.get('/api/config/stripe', (_req, res) => {
  const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY;
  if (!publishableKey || !publishableKey.startsWith('pk_')) {
    return res.status(503).json({ error: 'STRIPE_WEB_CONFIG_NOT_SET' });
  }
  return res.json({ publishableKey });
});

const ALLOWED_PROFILE_FIELDS = [
  'birthday', 'birthHour', 'birthDate', 'birthMinute', 'lunarDate',
  'gender', 'displayName', 'name', 'fullName',
  'ziweiData', 'handFeatures', 'faceFeatures', 'janovaRawOutput',
];

app.post('/api/users/:userId/profile', sessionAuth, async (req, res) => {
  const { userId } = req.params;
  if (req.auth.uid !== userId) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  // Strict field allowlist: prevents clients from writing server-managed fields
  // (freeSlot, freeAnswer, readingBundle, readingPreviews) or stuffing arbitrary
  // unbounded payloads into Firestore.
  const profileBody = {};
  for (const key of ALLOWED_PROFILE_FIELDS) {
    if (body[key] !== undefined) profileBody[key] = body[key];
  }
  if (typeof profileBody.displayName === 'string') {
    profileBody.displayName = profileBody.displayName.trim().slice(0, 120);
  }
  if (JSON.stringify(profileBody).length > 512 * 1024) {
    return res.status(413).json({ error: 'PROFILE_TOO_LARGE' });
  }

  const userRef = db.collection('users').doc(userId);
  const profileRef = userRef.collection('profiles').doc('current');
  const now = new Date().toISOString();

  // Preserve existing paymentStatus, currentTier, accountType, and createdAt on
  // returning users instead of clobbering them with default/client-supplied values.
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    await userRef.set({
      uid: userId,
      accountType: 'anonymous',
      authProvider: 'anonymous',
      paymentStatus: 'unpaid',
      currentTier: 'free',
      createdAt: now,
      updatedAt: now,
    });
  } else {
    await userRef.set({ uid: userId, updatedAt: now }, { merge: true });
  }
  await profileRef.set({ ...profileBody, updatedAt: now }, { merge: true });
  res.json({ ok: true });
});

app.get('/api/users/:userId/latest-reading', sessionAuth, async (req, res) => {
  const { userId } = req.params;
  if (req.auth.uid !== userId) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  const snap = await db.collection('users').doc(userId).collection('readings').orderBy('generatedAt', 'desc').limit(1).get();
  if (snap.empty) return res.status(404).json({ error: 'No reading found' });
  res.json(snap.docs[0].data());
});

async function executeMysticOrchestrator(userId, gateway, transactionId, amount) {
  try {
    const userRef = db.collection('users').doc(userId);
    const profileRef = userRef.collection('profiles').doc('current');
    const txnRef = userRef.collection('transactions').doc(transactionId);
    const profileSnap = await profileRef.get();
    if (!profileSnap.exists) throw new Error('Profile not found');
    const userData = profileSnap.data();

    await db.runTransaction(async (t) => {
      t.set(userRef, { paymentStatus: 'paid', currentTier: 'premium_v1', updatedAt: new Date().toISOString() }, { merge: true });
      t.set(txnRef, { transactionId, gateway, amount, status: 'success', createdAt: new Date().toISOString(), completedAt: new Date().toISOString() }, { merge: true });
    });

    const reading = await callDeepSeekAPI(userData);
    await userRef.collection('readings').add({ generatedAt: new Date().toISOString(), modelUsed: 'deepseek-v4-pro', pdfExportUrl: null, readingData: reading });
  } catch (error) {
    console.error('Pipeline failure', error);
  }
}

// ==========================================
// 🌟 API TỬ VI ĐẨU SỐ (Sử dụng iztro v2)
// ==========================================
app.get('/api/astro/ziwei', (req, res) => {
    try {
        const { birthday, birthHour, gender } = req.query;

        if (!birthday || birthHour === undefined || !gender) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu tham số. Yêu cầu: birthday (YYYY-MM-DD), birthHour (0-23), gender (male/female)'
            });
        }

        const hour = parseInt(birthHour);
        if (isNaN(hour) || hour < 0 || hour > 23) {
            return res.status(400).json({ success: false, message: 'birthHour phải là số từ 0 đến 23' });
        }

        // iztro dùng timeIndex (0-12 theo 时辰), không phải giờ dương lịch (0-23)
        const timeIndex = util.timeToIndex(hour);
        const astrolabe = astro.bySolar(birthday, timeIndex, gender);

        const menhPalace = astrolabe.palaces.find(p => p.name === '命宫') || null;
        const thanPalace = astrolabe.palaces.find(p => p.isBodyPalace) || null;

        res.json({
            success: true,
            data: {
                rawAstrolabe: JSON.parse(JSON.stringify(astrolabe)),
                summary: {
                    soul: astrolabe.soul,
                    fiveElementsClass: astrolabe.fiveElementsClass,
                    menh: menhPalace ? JSON.parse(JSON.stringify(menhPalace)) : null,
                    than: thanPalace ? JSON.parse(JSON.stringify(thanPalace)) : null
                }
            }
        });
    } catch (error) {
        console.error('❌ Ziwei API Error:', error);
        res.status(400).json({ success: false, message: 'Lỗi lập lá số: ' + error.message });
    }
});

// Bypass payment — test DeepSeek trực tiếp
app.post('/api/reading/generate', requireLegacyTestRoutes, sessionAuth, async (req, res) => {
  try {
    const reading = await callDeepSeekAPI(req.body);
    res.json({ success: true, reading });
  } catch (error) {
    console.error('❌ Reading generate error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

const previewsUidLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 12,
  keyFn: req => req.auth?.uid && `previews:uid:${req.auth.uid}`, errorCode: 'RATE_LIMITED',
});
const previewsIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 40,
  keyFn: req => `previews:ip:${clientIp(req)}`, errorCode: 'RATE_LIMITED',
});
const inFlightPreviews = new Map();

// Real, profile-specific short readings shown on the eight result cards.
app.post('/api/profiles/:profileId/previews', appCheckGuard, sessionAuth, previewsUidLimiter, previewsIpLimiter, async (req, res) => {
  try {
    const profileRef = db.collection('users').doc(req.auth.uid).collection('profiles').doc(req.params.profileId);
    const snap = await profileRef.get();
    if (!snap.exists) return res.status(404).json({ error:'NOT_FOUND' });
    const data = snap.data();
    if (data.readingPreviews && Object.keys(data.readingPreviews).length === 8) {
      return res.json({ previews:data.readingPreviews, cached:true });
    }
    // lang only affects a brand-new generation, same caveat as free/paid-answer.
    const lang = req.body?.lang === 'en' ? 'en' : 'vi';
    const flightKey = `${req.auth.uid}:${req.params.profileId}:${lang}`;
    let pending = inFlightPreviews.get(flightKey);
    if (!pending) {
      pending = (async () => {
        const generated = await callDeepSeekForPreviews(data, lang);
        await profileRef.update({ readingPreviews:generated, readingPreviewsCreatedAt:new Date() });
        return generated;
      })().finally(() => inFlightPreviews.delete(flightKey));
      inFlightPreviews.set(flightKey, pending);
    }
    const previews = await pending;
    return res.json({ previews, cached:false });
  } catch (error) {
    console.error('[reading-previews]', error.message);
    return res.status(502).json({ error:'PREVIEW_GENERATION_ERROR' });
  }
});

// Unauthenticated by design (public landing page), which makes it a
// brute-force oracle for active promo/operator codes without a throttle.
// Keyed by clientIp(), which resolves per-attacker now that `trust proxy: 1`
// is set above.
const discountResolveLimiter = makeDistributedRateLimiter({
  db, windowMs: 10 * 60 * 1000, max: 30, keyFn: req => `discount:ip:${clientIp(req)}`, errorCode: 'RATE_LIMITED',
});

// Resolve a six-character discount code without exposing private/operator
// values in public frontend source. Only the destination leaves the server.
app.post('/api/discount/resolve', discountResolveLimiter, async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ error:'INVALID_DISCOUNT_CODE' });
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  try {
    const snap = await db.collection('promo_codes').doc(codeHash).get();
    if (!snap.exists || snap.data().status !== 'active') return res.status(404).json({ error:'INVALID_DISCOUNT_CODE' });
    const productId = String(snap.data().productId || '');
    // tuviai.bundle.monthly (the current unified product — see CLAUDE.md §"Giá")
    // matches neither the public T-prefix/P-prefix convention below; per
    // DISCOUNT-CODE-RULES.md §2, the operator/bypass code (NOPAY9) is a
    // documented exception that resolves to Tử Vi regardless of prefix, and
    // /app/ is the bundle's home surface either way.
    const destination = productId.startsWith('phongthuy.') ? '/phongthuynha/?discount=1'
      : (productId.startsWith('tuvi.') || productId.startsWith('tuviai.')) ? '/app/?discount=1' : null;
    if (!destination) return res.status(404).json({ error:'INVALID_DISCOUNT_CODE' });
    return res.json({ destination });
  } catch (error) {
    console.error('[discount/resolve]', error.message);
    return res.status(503).json({ error:'DISCOUNT_SERVICE_ERROR' });
  }
});

// Every call is a paid OpenAI request. sessionAuth alone is not a cost
// control — Firebase Anonymous Auth issues sessions with no proof-of-work or
// CAPTCHA, so a single uid is trivial to script. The uid limit bounds spend
// per account; the IP limit is defense-in-depth against one attacker cycling
// through many uids from the same address.
const visionAnalyzeUidLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 8, // normal flow = 2 calls (hand + face) per profile, plus retry headroom
  keyFn: req => req.auth?.uid && `vision:uid:${req.auth.uid}`, errorCode: 'VISION_RATE_LIMITED',
});
const visionAnalyzeIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 30, keyFn: req => `vision:ip:${clientIp(req)}`, errorCode: 'VISION_RATE_LIMITED',
});

// Free answers are also a paid DeepSeek call each. uid is the primary key;
// IP stays a loose secondary signal only (families/offices/CGNAT in VN share
// addresses, so the IP ceiling is deliberately high).
const freeAnswerRateLimiters = [
  makeDistributedRateLimiter({
    db, windowMs: 60 * 60 * 1000, max: 6, // 1 claim + retry/poll headroom — the account-level slot allows only one answer anyway
    keyFn: req => req.auth?.uid && `freeanswer:uid:${req.auth.uid}`, errorCode: 'RATE_LIMITED',
  }),
  makeDistributedRateLimiter({
    db, windowMs: 60 * 60 * 1000, max: 40, keyFn: req => `freeanswer:ip:${clientIp(req)}`, errorCode: 'RATE_LIMITED',
  }),
];

app.post('/api/vision/analyze', appCheckGuard, sessionAuth, visionAnalyzeUidLimiter, visionAnalyzeIpLimiter, async (req, res) => {
  try {
    const { kind, imageData } = req.body || {};
    if ((kind !== 'hand' && kind !== 'face') || typeof imageData !== 'string' || !imageData.trim()) {
      return res.status(400).json({ error:'INVALID_VISION_INPUT' });
    }
    // Base64 expands bytes by ~4/3. Reject oversized captures before a paid API call.
    if (imageData.length > 8_000_000) return res.status(413).json({ error:'IMAGE_TOO_LARGE' });
    // Local OpenCV quality gate: rejects clearly-unusable captures (covered
    // lens, blown-out frame, hopeless blur, no face/hand in frame) for free
    // before the paid GPT Vision call. Fail-open — a failure of the gate
    // itself must never block the flow, so its errors only warn and fall
    // through to the vision API.
    try {
      const quality = await assessImageQuality(imageData, kind);
      if (!quality.ok) {
        // Logged so the gate thresholds can be tuned against real rejected
        // captures instead of guesswork (owner reported over-tight gating).
        console.warn('[vision/analyze] quality gate rejected', kind, quality.reasons.join(','), JSON.stringify(quality.metrics));
        return res.status(422).json({ error:'IMAGE_QUALITY_REJECTED', reasons:quality.reasons, metrics:quality.metrics });
      }
    } catch (precheckErr) {
      console.warn('[vision/analyze] OpenCV precheck skipped:', precheckErr.code || precheckErr.message);
    }
    const result = await analyzeVisionImage(kind, imageData);
    const ref = db.collection('users').doc(req.auth.uid).collection('vision_scans').doc('current');
    await ref.set({ [kind]:result, [`${kind}UpdatedAt`]:new Date() }, { merge:true });
    return res.json({ result });
  } catch (error) {
    console.error('[vision/analyze]', error.code || error.message);
    const status = error.code === 'OPENAI_VISION_NOT_CONFIGURED' ? 503 : 502;
    return res.status(status).json({ error:error.code || 'VISION_ANALYSIS_ERROR' });
  }
});

// Every call is a paid OpenAI request (before caching). uid bounds spend per
// account; IP is defense-in-depth against one attacker cycling uids.
const ttsUidLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 20, keyFn: req => req.auth?.uid && `tts:uid:${req.auth.uid}`, errorCode: 'TTS_RATE_LIMITED',
});
const ttsIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 60, keyFn: req => `tts:ip:${clientIp(req)}`, errorCode: 'TTS_RATE_LIMITED',
});

// TTS for a completed, persisted answer owned by the current session. The
// client cannot submit arbitrary text (which would expose a paid API relay).
// Audio is cached by (uid, profileId, answerKey, content-hash of the answer
// text) in Cloud Storage — repeat playback of the same answer, from any
// session/instance, never re-calls OpenAI. getOrGenerateTtsAudio also
// single-flights concurrent requests for the same answer and enforces the
// per-user + system-wide daily caps (see services/ttsCacheService.js).
app.post('/api/reading/tts', async (req, res) => {
  // Audio was removed from the paid plan in favor of 10 complete profiles.
  // Keep a deterministic response during the rollout so old cached clients
  // cannot trigger any new OpenAI TTS spend.
  return res.status(410).json({ error:'TTS_REMOVED' });
  /* istanbul ignore next -- legacy handler retained temporarily for rollback */
  try {
    const { profileId, qId } = req.body || {};
    if (!profileId || !qId || typeof profileId !== 'string' || typeof qId !== 'string') {
      return res.status(400).json({ error: 'MISSING_FIELDS' });
    }
    const profileRef = db.collection('users').doc(req.auth.uid).collection('profiles').doc(profileId);
    const profileSnap = await profileRef.get();
    if (!profileSnap.exists) return res.status(404).json({ error: 'NOT_FOUND' });

    const [paidSnap, freeSnap] = await Promise.all([
      profileRef.collection('answers').doc(qId).get(),
      profileRef.collection('answers').doc(`free_${qId}`).get(),
    ]);
    const paid = paidSnap.exists && paidSnap.data().status === 'done' ? paidSnap.data() : null;
    const free = freeSnap.exists ? freeSnap.data() : null;
    const text = paid?.text || free?.text;
    if (!text) return res.status(404).json({ error: 'ANSWER_NOT_FOUND' });
    const answerKey = paid ? qId : `free_${qId}`;

    const audio = await getOrGenerateTtsAudio(db, admin.storage().bucket(), synthesizeReadingAudio, {
      uid: req.auth.uid, profileId, answerKey, text,
    });
    res.set({
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(audio.length),
      'Cache-Control': 'private, max-age=3600',
    });
    return res.send(audio);
  } catch (error) {
    console.error('❌ TTS error:', error.message);
    const statusMap = {
      OPENAI_TTS_NOT_CONFIGURED: 503,
      TTS_DAILY_LIMIT_REACHED: 429,
      TTS_GLOBAL_DAILY_CAP_REACHED: 429,
      TTS_GENERATION_IN_PROGRESS: 409,
    };
    res.status(statusMap[error.code] || 502).json({ error: error.code || 'TTS_ERROR' });
  }
});

// Stripe: tao checkout session
app.post('/api/payment/stripe/checkout', requireLegacyTestRoutes, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ success: false, message: 'Stripe chua duoc cau hinh (thieu STRIPE_SECRET_KEY)' });
    const { userId: uid } = req.body;
    const origin = req.headers.origin || 'https://tuviai.net';
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: { name: 'Luan Giai Van Menh Toan Dien', description: 'Tu Vi Dau So + Chi Tay + Coi Tuong (AI)' },
          unit_amount: 999
        },
        quantity: 1
      }],
      mode: 'payment',
      client_reference_id: uid,
      success_url: `${origin}/app?payment=success`,
      cancel_url: `${origin}/app`
    });
    res.json({ success: true, url: session.url });
  } catch (error) {
    console.error('❌ Stripe error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ZaloPay: tao order
app.post('/api/payment/zalopay/order', requireLegacyTestRoutes, async (req, res) => {
  const appId = process.env.ZALOPAY_APP_ID;
  const key1 = process.env.ZALOPAY_KEY1;
  if (!appId || !key1) {
    return res.status(503).json({ success: false, message: 'ZaloPay chua duoc cau hinh (thieu ZALOPAY_APP_ID, ZALOPAY_KEY1)' });
  }
  try {
    const { userId: uid } = req.body;
    const appTransId = `${new Date().toISOString().slice(0,10).replace(/-/g,'')}_${Date.now()}`;
    const embedData = JSON.stringify({ userId: uid });
    const items = JSON.stringify([{ itemid: 'reading_premium', itemname: 'Luan Giai Van Menh', itemprice: 99000, itemquantity: 1 }]);
    const amount = 99000;
    const appTime = Date.now();
    const rawMac = `${appId}|${appTransId}|${uid}|${amount}|${appTime}|${embedData}|${items}`;
    const mac = crypto.createHmac('sha256', key1).update(rawMac).digest('hex');
    const r = await axios.post(process.env.ZALOPAY_API_URL || 'https://openapi.zalopay.vn/v2/create', {
      app_id: appId, app_user: uid, app_time: appTime, app_trans_id: appTransId,
      amount, item: items, embed_data: embedData,
      description: 'Luan Giai Van Menh Toan Dien — Janova', bank_code: '', mac
    });
    res.json({ success: r.data.return_code === 1, orderUrl: r.data.order_url, message: r.data.return_message });
  } catch (error) {
    console.error('❌ ZaloPay error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Lightweight code validator for website (no orchestration — client calls reading API directly)
app.post('/api/payment/check-code', requireLegacyTestRoutes, (req, res) => {
  const { offerCode } = req.body || {};
  if (!offerCode) return res.status(400).json({ valid: false });
  const VALID = new Set(['010100', '101000']);
  res.json({ valid: VALID.has(offerCode.trim().toUpperCase()) });
});

// Offer code: bypass payment for internal use
app.post('/api/payment/redeem-code', requireLegacyTestRoutes, sessionAuth, async (req, res) => {
  const { userId, offerCode } = req.body || {};
  if (!userId || !offerCode) return res.status(400).json({ success: false, message: 'Thiếu thông tin' });
  if (req.auth.uid !== userId) return res.status(403).json({ success: false, message: 'FORBIDDEN' });

  const VALID_CODES = new Set(['010100', '101000']);
  if (!VALID_CODES.has(offerCode.trim().toUpperCase())) {
    return res.json({ success: false, message: 'Mã không hợp lệ hoặc đã hết hạn' });
  }

  try {
    const profileSnap = await db.collection('users').doc(userId).collection('profiles').doc('current').get();
    if (!profileSnap.exists) {
      return res.json({ success: false, message: 'Chưa có dữ liệu người dùng. Vui lòng hoàn tất xem lá số trước.' });
    }
    const txnId = 'code_' + offerCode.trim() + '_' + Date.now();
    executeMysticOrchestrator(userId, 'offer_code', txnId, 0);
    return res.json({ success: true, message: 'Mã hợp lệ! Đang chuẩn bị luận giải...' });
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
});

// Almanac: ngày giờ tốt xấu
app.get('/api/almanac/date', (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    const data = getAlmanacForDate(date);
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Sánh đôi hôn nhân — free feature (no entitlement/quota), but still a paid
// DeepSeek call per request, so it needs the same abuse gates as the other
// AI-cost routes: session + App Check + rate limit + input validation.
function validateCompatPerson(p) {
  if (!p || typeof p !== 'object') return 'MISSING_PERSON';
  const date = p.date;
  if (!date || typeof date !== 'object') return 'INVALID_DATE';
  if (!Number.isInteger(date.y) || date.y < 1900 || date.y > 2100) return 'INVALID_DATE';
  if (!Number.isInteger(date.m) || date.m < 1 || date.m > 12) return 'INVALID_DATE';
  if (!Number.isInteger(date.d) || date.d < 1 || date.d > 31) return 'INVALID_DATE';
  // hour is a "canh" index (12 two-hour Chinese time blocks), not a 0-23 hour —
  // matches CANH[] in frontend/public/index.html's CompatInfoScreen.
  if (!Number.isInteger(p.hour) || p.hour < 0 || p.hour > 11) return 'INVALID_HOUR';
  if (p.gender !== 'male' && p.gender !== 'female') return 'INVALID_GENDER';
  return null;
}

const compatUidLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 10, keyFn: req => req.auth?.uid && `compat:uid:${req.auth.uid}`, errorCode: 'COMPAT_RATE_LIMITED',
});
const compatIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 30, keyFn: req => `compat:ip:${clientIp(req)}`, errorCode: 'COMPAT_RATE_LIMITED',
});

app.post('/api/compatibility/analyze', appCheckGuard, sessionAuth, compatUidLimiter, compatIpLimiter, async (req, res) => {
  try {
    const { person1, person2 } = req.body || {};
    const personErr = validateCompatPerson(person1) || validateCompatPerson(person2);
    if (personErr) return res.status(400).json({ success: false, message: personErr });

    function canhToHour(i) { return i === 0 ? 23 : i * 2 - 1; }
    function padZ(n) { return String(n).padStart(2, '0'); }

    const buildZiwei = (p) => {
      const birthday = `${p.date.y}-${padZ(p.date.m)}-${padZ(p.date.d)}`;
      const hour = canhToHour(p.hour);
      const timeIndex = util.timeToIndex(hour);
      const astrolabe = astro.bySolar(birthday, timeIndex, p.gender);
      const raw = JSON.parse(JSON.stringify(astrolabe));
      return {
        birthday,
        rawAstrolabe: raw,
        summary: {
          soul: astrolabe.soul,
          fiveElementsClass: astrolabe.fiveElementsClass,
          menh: JSON.parse(JSON.stringify(astrolabe.palaces.find(pl => pl.name === '命宫') || null)),
        },
      };
    };

    const [ziwei1, ziwei2] = await Promise.all([
      Promise.resolve(buildZiwei(person1)),
      Promise.resolve(buildZiwei(person2)),
    ]);

    const compatResult = analyzeCompatibility(
      { birthday: ziwei1.birthday, gender: person1.gender },
      { birthday: ziwei2.birthday, gender: person2.gender }
    );

    const aiReading = await callDeepSeekForCompatibility(compatResult, ziwei1, ziwei2);

    res.json({ success: true, data: { ...compatResult, aiReading, ziwei1, ziwei2 } });
  } catch (e) {
    console.error('❌ Compatibility error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

// ==========================================
// 🔮 GEMINI API — per-palace readings for /explore/
// ==========================================
// /explore/ has no login system today and its product role is undecided (see
// CLAUDE.md) — full sessionAuth/entitlement is deferred until that's decided.
// Stopgap: App Check (blocks non-browser scripted traffic once enforced) +
// IP rate limit (blocks unbounded scripted volume even in monitor mode) closes
// the immediate scripted-abuse gap without depending on a login flow. Key is
// prefixed per-route so the two limiters don't share one IP's budget.
const readingsIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 60, keyFn: req => `readings:${clientIp(req)}`, errorCode: 'EXPLORE_RATE_LIMITED',
});
const transitIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 60, keyFn: req => `transit:${clientIp(req)}`, errorCode: 'EXPLORE_RATE_LIMITED',
});

app.post('/api/readings', exploreAppCheckGuard, readingsIpLimiter, async (req, res) => {
  const { cungName, stars, inputData, tone } = req.body;
  if (!cungName) return res.status(400).json({ error: 'Tên cung không được để trống' });
  const { name, gender, birthDate, birthTime } = inputData || {};

  const getFallback = () => {
    const toneSuffix = tone === 'logical' ? ' [Khoa Học & Đời Thường]' : ' [Cổ Phong Huyền Học]';
    const cungMap = { 'Mệnh':'Cung Mệnh cốt tủy quyết định thần thái, bản lĩnh gốc và tổng quan thăng trầm đời người.', 'Quan Lộc':'Cung Quan Lộc soi sáng công danh sự nghiệp, đường quyền thế và sứ mệnh gánh vác việc lớn.', 'Tài Bạch':'Cung Tài Bạch chi phối lộc tài, phương thức kiếm tiền và thói quen thụ hưởng của chân mệnh.', 'Phu Thê':'Cung Phu Thê hé lộ dung nhan, phẩm hạnh đối tác trăm năm song hành kiến tạo hạnh phúc gia đình.', 'Phúc Đức':'Cung Phúc Đức phản ánh cội nguồn nghiệp quả, phúc phận tâm linh và dòng chảy gia đạo tổ tiên.' };
    const starMap = { 'Tử Vi':'Đế tinh Tử Vi tối tôn tối quý tọa cung đem đến phong thái ung dung tự tại.', 'Thiên Phủ':'Chủ tinh Thiên Phủ mang lại phúc điền giàu sang ổn định.', 'Vũ Khúc':'Kinh tài tinh Vũ Khúc chủ về tài lộc hanh thông thực phẩm đầy đủ.', 'Thái Dương':'Cực tinh Thái Dương bộc phát chí hướng quang minh lỗi lạc.', 'Thiên Cơ':'Mưu tinh Thiên Cơ tượng trưng cho trí năng tuyệt đỉnh.' };
    const parsedStars = Array.isArray(stars) ? stars : [];
    const mainStars = parsedStars.filter(s => starMap[s]);
    const secStars = parsedStars.filter(s => !starMap[s]);
    const intro = cungMap[cungName] || `Cung ${cungName} phản ánh thế đứng ngôi sao chiếu mệnh của bạn tại thiên bàn.`;
    const body = mainStars.length > 0 ? mainStars.map(s => starMap[s]).join(' ') : 'Đây là cung Vô Chính Diệu linh hoạt hấp thụ tinh chất từ các phương tam hợp chiếu.';
    const traits = mainStars.concat(secStars).slice(0, 3);
    while (traits.length < 3) traits.push('Bản lĩnh thiên địa', 'Vũ trụ an lành', 'Kiến tạo mệnh số');
    return { summary: `${cungName} hỷ xả cát tường, hanh thông tấn tài.${toneSuffix}`, traits, analysis: `${intro}\n\n${body}`, advice: tone === 'spiritual' ? 'Hãy giữ tâm thái nhã nhặn, lấy tĩnh chế động và chú trọng bồi dưỡng các mối quan hệ hỗ trợ trung thành.' : 'Hãy xây dựng kế hoạch kỷ luật chi tiết, phối hợp đồng đội đáng tin cậy và nắm lấy quyền chủ động.' };
  };

  if (!geminiAI) return res.json(getFallback());

  const toneText = tone === 'logical' ? 'khoa học, logic, khách quan, định hướng hành động thực tiễn' : 'huyền bí, tâm linh cổ học, sâu sắc, ngữ khí cổ phong tinh tế';
  const promptText = `Hãy luận giải cung số trong khoa học Tử Vi cổ học dựa trên thông tin sau:\n- Họ và tên: ${name || 'Nặc danh'}\n- Giới tính: ${gender === 'male' ? 'Nam' : 'Nữ'}\n- Ngày sinh: ${birthDate || 'Chưa cung cấp'}\n- Giờ sinh: ${birthTime || 'Chưa cung cấp'}\nCung cần luận giải: Cung ${cungName}.\nCác sao: ${Array.isArray(stars) && stars.length ? stars.join(', ') : 'Cơ Bản'}.\nGiọng điệu: ${toneText}.`;

  try {
    const resp = await geminiAI.models.generateContent({
      model: 'gemini-2.0-flash',
      contents: promptText,
      config: { systemInstruction: 'Bạn là bậc thầy Tử Vi cổ học lỗi lạc. Trả về JSON duy nhất với các field: summary (string), traits (array of 3 strings), analysis (string), advice (string). Không thêm bất kỳ text nào ngoài JSON.', responseMimeType: 'application/json' }
    });
    const clean = (resp.text || '').replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  } catch (_) {
    return res.json(getFallback());
  }
});

app.post('/api/transit', exploreAppCheckGuard, transitIpLimiter, async (req, res) => {
  const { inputData, currentDate } = req.body;
  const { name, gender, birthDate, birthTime } = inputData || {};
  const todayStr = currentDate || new Date().toISOString().split('T')[0];

  const getFallback = () => {
    const dateNum = todayStr.split('-').reduce((a, v) => a + (parseInt(v) || 0), 0);
    const nameSum = (name || 'Thành Nhân').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    const seed = (dateNum + nameSum) % 100;
    const energies = [{ theme:'Thái Dương Minh Chiếu', rate:88, heading:'Hào quang cát tường, hanh thông thế sự' },{ theme:'Thái Âm Tịnh Tâm', rate:82, heading:'Trực giác nhạy bén, thiên hướng nội tâm' },{ theme:'Thiên Đồng Hiếu Hỷ', rate:92, heading:'Gặp gỡ quý nhân, hỷ xả bình an' },{ theme:'Vũ Khúc Kinh Tài', rate:85, heading:'Cơ duyên tiền tài, quyết sách thiết thực' },{ theme:'Thiên Lương Hộ Thể', rate:90, heading:'Phúc tinh che chở, tai ách hóa giải' },{ theme:'Thất Sát Kiên Trinh', rate:65, heading:'Chấn chỉnh kỷ luật, vượt qua ách tắc' }];
    const e = energies[seed % energies.length];
    const hours = [['07:00-09:00 (Thìn)','11:00-13:00 (Ngọ)','17:00-19:00 (Dậu)'],['05:00-07:00 (Mão)','13:00-15:00 (Mùi)','21:00-23:00 (Hợi)'],['09:00-11:00 (Tỵ)','15:00-17:00 (Thân)','19:00-21:00 (Tuất)']];
    return { transitEnergy:e.theme, energyRating:e.rate, transitHeading:e.heading, transitBody:`Dưới sự vận động của ${e.theme}, hôm nay mang đến nguồn năng lượng dồi dào cho ${name || 'Mệnh chủ'}. Hãy tận dụng chu kỳ cát địa này.`, auspiciousHours:hours[seed % hours.length], celestialAdvice:'Hãy giữ tâm thái nhã nhặn, lấy tĩnh chế động và chú trọng bồi dưỡng các mối quan hệ hỗ trợ.' };
  };

  if (!geminiAI) return res.json(getFallback());

  try {
    const promptText = `Lập bản lưu nhật (Daily Transit) cho: ${name || 'Nặc danh'}, ${gender === 'male' ? 'Nam' : 'Nữ'}, sinh ${birthDate}, giờ ${birthTime}. Ngày dự báo: ${todayStr}. Trả về JSON với: transitEnergy (string), energyRating (số 1-100), transitHeading (string), transitBody (string ~100-150 chữ), auspiciousHours (array 3 string), celestialAdvice (string).`;
    const resp = await geminiAI.models.generateContent({
      model: 'gemini-2.0-flash',
      contents: promptText,
      config: { systemInstruction: 'Bạn là nhà chiêm tinh Tử Vi cao cấp. Trả về JSON chuẩn xác không kèm text thừa.', responseMimeType: 'application/json' }
    });
    const clean = (resp.text || '').replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  } catch (_) {
    return res.json(getFallback());
  }
});

// ==========================================
// 🏔 PHONG THỦY ĐẤT ĐAI — Loan Đầu Hình Thế
// ==========================================

// Step 1: Geometry analysis — instant, no API cost
app.post('/api/land/geometry', (req, res) => {
  try {
    const { polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers } = req.body;
    if (!polygon || polygon.length < 3) return res.status(400).json({ success: false, message: 'Cần ít nhất 3 điểm GPS cho polygon' });
    if (heading === undefined) return res.status(400).json({ success: false, message: 'Thiếu heading (hướng mặt tiền)' });

    const result = analyzeLandGeometry({ polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers });

    // Tính tên hướng
    const directions = ['BẮC','ĐÔNG BẮC','ĐÔNG','ĐÔNG NAM','NAM','TÂY NAM','TÂY','TÂY BẮC'];
    const directionName = directions[Math.round(((heading % 360) + 360) % 360 / 45) % 8];

    res.json({ success: true, data: { ...result, directionName, directionInfo: DIRECTION_MEANINGS[directionName] } });
  } catch (e) {
    console.error('❌ Land geometry error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

// Step 2 (land) + house feng shui analysis: gated behind session auth +
// account-scoped entitlement (phongthuy.dat.full / phongthuy.nha.full) —
// see backend/routes/phongThuyAnalyze.js. Pricing for both is still
// draft/disabled in scripts/products-v1.json, so these currently 403 for
// everyone until entitlements are actually granted.
app.use('/api', makePhongThuyAnalyzeRouter({
  db,
  firebaseAuth: admin.auth(),
  analyzeLandGeometry,
  callDeepSeekLand,
  DIRECTION_MEANINGS,
  callDeepSeekHouse,
  headingToDirection,
  DIRECTION_INFO,
}));

app.use('/api', makeAuthSessionRouter({
  db,
  firebaseAuth: admin.auth(),
  opts: {
    // Browsers reject Secure cookies on the plain-HTTP local test server.
    // Cloud Run forwards the original HTTPS protocol, so production cookies
    // remain Secure while localhost can hold a working development session.
    cookieSecure: req => {
      const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0].trim().toLowerCase();
      return req.secure === true || forwardedProto === 'https';
    },
  },
}));
app.use('/api', makeEmailVerificationRouter({ db, firebaseAuth: admin.auth() }));
const passwordResetLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 5,
  keyFn: req => `password-reset:${clientIp(req)}`,
  errorCode: 'PASSWORD_RESET_RATE_LIMITED',
});

app.use('/api/auth/send-password-reset', passwordResetLimiter);
app.use('/api', makePasswordResetRouter({ firebaseAuth: admin.auth() }));
app.use('/api', makeEmailPreferencesRouter({ db }));
app.use('/api', makeAdminRouter({ db, firebaseAuth: admin.auth() }));
// App Check on the remaining AI-cost paths (previews/vision are guarded at
// their inline definitions above; iching below).
const ichingIpLimiter = makeDistributedRateLimiter({
  db, windowMs: 60 * 60 * 1000, max: 12,
  keyFn: req => `iching:ip:${clientIp(req)}`, errorCode: 'RATE_LIMITED',
});
app.use('/api/profiles/:profileId/free-answer', appCheckGuard);
app.use('/api/profiles/:profileId/question-answer', appCheckGuard);
app.use('/api/iching/interpret', appCheckGuard, ichingIpLimiter);
app.use('/api', makeFreeAnswerRouter({
  db,
  firebaseAuth: admin.auth(),
  callDeepSeekForQuestion,
  callDeepSeekForReadingBundle,
  opts: {
    rateLimiters: freeAnswerRateLimiters,
    getIpClaimId: req => hashIp(clientIp(req)),
    requireVerifiedIdentity: requireVerifiedIdentityForFreeAnswer,
  },
}));
app.use('/api', makePaidAnswerRouter({ db, firebaseAuth: admin.auth(), callDeepSeekForQuestion, callDeepSeekForReadingBundle }));
app.use('/api', makePromoCheckoutRouter({ db, firebaseAuth: admin.auth() }));
app.use('/api', makeCheckoutRouter({ db, firebaseAuth: admin.auth(), stripe }));
app.use('/api', makeStripeSubscriptionCheckoutRouter({ db, firebaseAuth: admin.auth(), stripe }));
app.use('/api', makeBankQrCheckoutRouter({ db, firebaseAuth: admin.auth() }));
app.use('/api', makeIChingRouter({ db, callDeepSeekForIChing }));
app.use('/api', makeTuviProfilesRouter({ db, firebaseAuth: admin.auth() }));
app.use('/api', makeFengShuiProfilesRouter({ db }));
app.use('/api', makeSubscriptionStatusRouter({ db, firebaseAuth: admin.auth(), stripe }));
app.use('/api', makeInternalTriggersRouter({ db, firebaseAuth: admin.auth() }));
// ── Health check — lightweight probe for Cloud Run / load balancer liveness ──
app.get('/healthz', (_, res) => res.status(200).json({ status: 'ok' }));

// ── Global error handler — catch-all for unhandled Express errors ────────────
// Express 5 propagates async throws automatically; this ensures they never
// leak stack traces to the client.
app.use((err, _req, res, _next) => {
  console.error('[global-error-handler]', err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'INTERNAL_ERROR' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Server listening on ${port}`));

// ── Process-level crash handlers — log and exit cleanly ─────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
  // Don't process.exit here — Cloud Run restarts the container automatically.
  // Logging is sufficient for observability; crashing would drop all in-flight
  // requests. Node 16+ already emits a warning but does not exit.
});

process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  // Uncaught exceptions leave the process in an undefined state — exit so
  // Cloud Run can start a fresh instance.
  process.exit(1);
});
