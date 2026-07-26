'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeRequireAdminMiddleware } = require('../middleware/requireAdmin');
const { makeDistributedRateLimiter } = require('../middleware/distributedRateLimit');
const { getIdentityByUid } = require('../services/authIdentityService');
const { recordAdminRead } = require('../services/adminAuditService');

function clean(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(clean);
  return Object.fromEntries(Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .map(([key, child]) => [key, clean(child)]));
}

function pick(source, keys) {
  const result = {};
  for (const key of keys) {
    if (source && source[key] !== undefined) result[key] = clean(source[key]);
  }
  return result;
}

function millis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function docs(snapshot) {
  return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}

const PROFILE_FIELDS = [
  'displayName', 'name', 'fullName', 'gender', 'birthDate', 'birthday',
  'birthHour', 'birthMinute', 'lunarDate', 'createdAt', 'updatedAt',
];
const FENG_SHUI_FIELDS = [
  'displayName', 'name', 'type', 'kind', 'gender', 'birthDate', 'birthday',
  'birthHour', 'address', 'createdAt', 'updatedAt',
];
const PURCHASE_FIELDS = [
  'purchaseId', 'uid', 'profileId', 'productId', 'productName', 'gateway',
  'payerEmail', 'status', 'priceSnapshot', 'billingModel', 'subscriptionKey',
  'promoCodeHash', 'providerOrderId', 'stripeSessionId', 'stripeCustomerId',
  'createdAt', 'paidAt', 'updatedAt',
];
const SUBSCRIPTION_FIELDS = [
  'productId', 'status', 'currentPeriodStart', 'currentPeriodEnd',
  'periodNumber', 'usageThisPeriod', 'quotaLimit', 'cancelAtPeriodEnd',
  'createdAt', 'updatedAt',
];
const ENTITLEMENT_FIELDS = [
  'productId', 'status', 'active', 'expiresAt', 'quotaLimit', 'usage',
  'purchaseId', 'createdAt', 'updatedAt',
];
const PROMO_FIELDS = [
  'productId', 'status', 'usedCount', 'maxUses', 'perUserLimit', 'validFrom',
  'expiresAt', 'version', 'createdAt', 'updatedAt',
];

function purchaseView(row) {
  return { id: row.id, ...pick(row, PURCHASE_FIELDS) };
}

async function loadCollection(ref) {
  return docs(await ref.get());
}

async function loadCustomer(db, firebaseAuth, { uid, email }) {
  const user = uid
    ? await firebaseAuth.getUser(uid)
    : await firebaseAuth.getUserByEmail(email);

  const userRef = db.collection('users').doc(user.uid);
  const identityPromise = getIdentityByUid(db, user.uid);
  const [userDoc, profiles, fengShuiProfiles, subscriptions, entitlements, purchaseSnap, identity] = await Promise.all([
    userRef.get(),
    loadCollection(userRef.collection('profiles')),
    loadCollection(userRef.collection('fengShuiProfiles')),
    loadCollection(userRef.collection('subscriptions')),
    loadCollection(userRef.collection('entitlements')),
    db.collection('purchases').where('uid', '==', user.uid).limit(100).get(),
    identityPromise,
  ]);
  const appUserDoc = identity && identity.app_user_id
    ? await db.collection('app_users').doc(identity.app_user_id).get()
    : null;

  return {
    account: {
      uid: user.uid,
      email: user.email || null,
      emailVerified: user.emailVerified === true,
      disabled: user.disabled === true,
      displayName: user.displayName || null,
      providers: (user.providerData || []).map(provider => provider.providerId),
      createdAt: user.metadata && user.metadata.creationTime || null,
      lastSignInAt: user.metadata && user.metadata.lastSignInTime || null,
      isAdmin: user.customClaims && user.customClaims.isAdmin === true,
    },
    appUser: appUserDoc && appUserDoc.exists
      ? { id: appUserDoc.id, ...pick(appUserDoc.data(), ['display_name', 'account_status', 'locale', 'timezone', 'created_at', 'updated_at']) }
      : null,
    userDocumentExists: userDoc.exists,
    profiles: profiles.map(row => ({ id: row.id, ...pick(row, PROFILE_FIELDS), hasReading: Boolean(row.reading || row.readingBundle || row.ziweiData) })),
    fengShuiProfiles: fengShuiProfiles.map(row => ({ id: row.id, ...pick(row, FENG_SHUI_FIELDS), hasAnalysis: Boolean(row.analysis || row.result) })),
    subscriptions: subscriptions.map(row => ({ id: row.id, ...pick(row, SUBSCRIPTION_FIELDS) })),
    entitlements: entitlements.map(row => ({ id: row.id, ...pick(row, ENTITLEMENT_FIELDS) })),
    purchases: docs(purchaseSnap).sort((a, b) => millis(b.createdAt) - millis(a.createdAt)).map(purchaseView),
  };
}

async function loadPurchases(db, { limit, status }) {
  // Fetch extra rows before an in-memory status filter. This avoids a new
  // composite Firestore index for a support-only screen.
  const fetchLimit = status ? Math.min(limit * 5, 500) : limit;
  const snapshot = await db.collection('purchases').orderBy('createdAt', 'desc').limit(fetchLimit).get();
  const rows = docs(snapshot);
  return rows.filter(row => !status || row.status === status).slice(0, limit).map(purchaseView);
}

async function loadPromos(db, { limit }) {
  const rows = docs(await db.collection('promo_codes').limit(500).get())
    .sort((a, b) => millis(b.createdAt) - millis(a.createdAt))
    .slice(0, limit);
  return rows.map(row => ({
    id: row.id,
    codeRef: String(row.codeHash || row.id).slice(0, 12),
    ...pick(row, PROMO_FIELDS),
  }));
}

async function listAllUsers(firebaseAuth) {
  const users = [];
  let pageToken;
  do {
    const page = await firebaseAuth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

async function loadMetrics(db, firebaseAuth) {
  const [users, purchaseSnap] = await Promise.all([
    listAllUsers(firebaseAuth),
    db.collection('purchases').orderBy('createdAt', 'desc').limit(500).get(),
  ]);
  const purchases = docs(purchaseSnap);
  const statuses = {};
  const gateways = {};
  const revenueByCurrency = {};
  const payingUids = new Set();

  for (const purchase of purchases) {
    const status = purchase.status || 'unknown';
    statuses[status] = (statuses[status] || 0) + 1;
    const gateway = purchase.gateway || 'unknown';
    gateways[gateway] = (gateways[gateway] || 0) + 1;
    if (status === 'paid') {
      if (purchase.uid) payingUids.add(purchase.uid);
      const price = purchase.priceSnapshot || {};
      const currency = String(price.currency || 'unknown').toUpperCase();
      const amountMinor = Number(price.amountMinor || 0);
      revenueByCurrency[currency] = (revenueByCurrency[currency] || 0) + amountMinor;
    }
  }

  return {
    computedAt: new Date().toISOString(),
    users: {
      total: users.length,
      verified: users.filter(user => user.emailVerified).length,
      disabled: users.filter(user => user.disabled).length,
      admins: users.filter(user => user.customClaims && user.customClaims.isAdmin === true).length,
      payingInLatestPurchases: payingUids.size,
    },
    purchases: {
      sampled: purchases.length,
      statuses,
      gateways,
      revenueMinorByCurrency: revenueByCurrency,
    },
  };
}

function parseLimit(value, fallback = 50) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 100 ? parsed : null;
}

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router = express.Router();
  const sessionAuth = opts.sessionAuth || makeSessionAuthMiddleware(db, opts);
  const requireAdmin = opts.requireAdmin || makeRequireAdminMiddleware(firebaseAuth);
  const audit = opts.audit || (event => recordAdminRead(db, event));
  const services = {
    customer: opts.loadCustomer || (input => loadCustomer(db, firebaseAuth, input)),
    purchases: opts.loadPurchases || (input => loadPurchases(db, input)),
    promos: opts.loadPromos || (input => loadPromos(db, input)),
    metrics: opts.loadMetrics || (() => loadMetrics(db, firebaseAuth)),
  };
  const limiter = opts.rateLimiter || makeDistributedRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 120,
    keyFn: req => `admin:${req.auth && req.auth.uid}`,
    errorCode: 'ADMIN_RATE_LIMITED',
    collection: 'rate_limits_admin',
  });

  router.use('/admin', sessionAuth, requireAdmin, limiter);

  router.get('/admin/me', async (req, res) => {
    await audit({ adminUid: req.auth.uid, action: 'admin.me' });
    res.json({
      uid: req.adminUser.uid,
      email: req.adminUser.email || null,
      displayName: req.adminUser.displayName || null,
    });
  });

  router.get('/admin/customer', async (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if ((!uid && !email) || (uid && email)) {
      return res.status(400).json({ error: 'PROVIDE_EXACTLY_ONE_CUSTOMER_IDENTIFIER' });
    }
    try {
      const customer = await services.customer(uid ? { uid } : { email });
      await audit({ adminUid: req.auth.uid, action: 'customer.lookup', targetUid: customer.account.uid });
      return res.json(customer);
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(404).json({ error: 'CUSTOMER_NOT_FOUND' });
      }
      throw err;
    }
  });

  router.get('/admin/purchases', async (req, res) => {
    const limit = parseLimit(req.query.limit);
    if (!limit) return res.status(400).json({ error: 'INVALID_LIMIT' });
    const status = typeof req.query.status === 'string' && req.query.status.trim()
      ? req.query.status.trim() : null;
    const purchases = await services.purchases({ limit, status });
    await audit({ adminUid: req.auth.uid, action: 'purchases.list' });
    return res.json({ purchases });
  });

  router.get('/admin/promos', async (req, res) => {
    const limit = parseLimit(req.query.limit);
    if (!limit) return res.status(400).json({ error: 'INVALID_LIMIT' });
    const promos = await services.promos({ limit });
    await audit({ adminUid: req.auth.uid, action: 'promos.list' });
    return res.json({ promos });
  });

  router.get('/admin/metrics', async (req, res) => {
    const metrics = await services.metrics();
    await audit({ adminUid: req.auth.uid, action: 'metrics.read' });
    return res.json(metrics);
  });

  return router;
}

module.exports = {
  makeRouter,
  clean,
  parseLimit,
  loadCustomer,
  loadPurchases,
  loadPromos,
  loadMetrics,
};
