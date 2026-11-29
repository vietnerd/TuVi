'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const {
  makeRequireAdminMiddleware,
  makeRequireSuperAdminMiddleware,
  hasAdminClaim,
  hasSuperAdminClaim,
} = require('../middleware/requireAdmin');
const { makeDistributedRateLimiter } = require('../middleware/distributedRateLimit');
const { getIdentityByUid } = require('../services/authIdentityService');
const { recordAdminRead } = require('../services/adminAuditService');
const { loadTrafficReport } = require('../services/trafficService');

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
      isAdmin: hasAdminClaim(user),
      isSuperAdmin: hasSuperAdminClaim(user),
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
      admins: users.filter(hasAdminClaim).length,
      superAdmins: users.filter(hasSuperAdminClaim).length,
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

function parsePage(value, fallback = 1) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 10000 ? parsed : null;
}

function parseDays(value, fallback = 14) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 90 ? parsed : null;
}

async function deleteCollectionDocs(colRef) {
  if (!colRef || typeof colRef.get !== 'function') return;
  const snap = await colRef.get().catch(() => ({ docs: [] }));
  for (const doc of snap.docs || []) {
    if (doc.ref && typeof doc.ref.delete === 'function') {
      await doc.ref.delete().catch(() => {});
    }
  }
}

async function cleanupDeletedUserFirestore(db, uid) {
  if (!db || typeof db.collection !== 'function') return;
  const userRef = db.collection('users').doc(uid);
  // Delete nested answers under each profile before deleting profile docs
  if (typeof userRef.collection === 'function') {
    const profilesRef = userRef.collection('profiles');
    const profilesSnap = await profilesRef.get().catch(() => ({ docs: [] }));
    for (const pDoc of profilesSnap.docs || []) {
      if (pDoc.ref && typeof pDoc.ref.collection === 'function') {
        await deleteCollectionDocs(pDoc.ref.collection('answers'));
      }
      if (pDoc.ref && typeof pDoc.ref.delete === 'function') {
        await pDoc.ref.delete().catch(() => {});
      }
    }
    for (const sub of ['fengShuiProfiles', 'subscriptions', 'entitlements', 'readings', 'transactions']) {
      await deleteCollectionDocs(userRef.collection(sub));
    }
  }
  if (typeof userRef.delete === 'function') {
    await userRef.delete().catch(() => {});
  }
  // Revoke active server sessions and auth identity mappings
  for (const colName of ['sessions', 'auth_identities']) {
    const col = db.collection(colName);
    if (col && typeof col.where === 'function') {
      const snap = await col.where('uid', '==', uid).get().catch(() => ({ docs: [] }));
      for (const d of snap.docs || []) {
        if (d.ref && typeof d.ref.delete === 'function') {
          await d.ref.delete().catch(() => {});
        }
      }
    }
  }
}

async function loadUsersList(db, firebaseAuth, {
  limit = 25,
  page = 1,
  filter = 'all',
  sort = 'lastSignIn',
  order = 'desc',
  q = '',
} = {}) {
  const [users, paidSnap] = await Promise.all([
    listAllUsers(firebaseAuth),
    db.collection('purchases').orderBy('createdAt', 'desc').limit(500).get().catch(() => ({ docs: [] })),
  ]);
  const paidUids = new Set();
  for (const doc of paidSnap.docs || []) {
    const p = doc.data();
    if (p && p.status === 'paid' && p.uid) paidUids.add(p.uid);
  }

  const query = String(q || '').trim().toLowerCase();
  const mapped = users.map(u => {
    const providers = (u.providerData || []).map(p => p.providerId);
    const isAnonymous = providers.length === 0 && !u.email;
    return {
      uid: u.uid,
      email: u.email || null,
      displayName: u.displayName || null,
      emailVerified: u.emailVerified === true,
      disabled: u.disabled === true,
      providers,
      isAnonymous,
      isAdmin: hasAdminClaim(u),
      isSuperAdmin: hasSuperAdminClaim(u),
      hasPaid: paidUids.has(u.uid),
      createdAt: u.metadata && u.metadata.creationTime || null,
      lastSignInAt: u.metadata && u.metadata.lastSignInTime || null,
    };
  });

  const filtered = mapped.filter(u => {
    if (filter === 'verified' && !u.emailVerified) return false;
    if (filter === 'anonymous' && !u.isAnonymous) return false;
    if (filter === 'paid' && !u.hasPaid) return false;
    if (filter === 'disabled' && !u.disabled) return false;
    if (filter === 'admin' && !u.isAdmin && !u.isSuperAdmin) return false;
    if (query) {
      const hay = `${u.email || ''} ${u.displayName || ''} ${u.uid}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const dir = order === 'asc' ? 1 : -1;
  const statusRank = u => (u.disabled ? 0 : (u.hasPaid ? 3 : (u.emailVerified ? 2 : 1)));
  filtered.sort((a, b) => {
    let cmp = 0;
    if (sort === 'created') {
      cmp = millis(a.createdAt) - millis(b.createdAt);
    } else if (sort === 'email') {
      const ae = (a.email || `~${a.uid}`).toLowerCase();
      const be = (b.email || `~${b.uid}`).toLowerCase();
      cmp = ae.localeCompare(be);
    } else if (sort === 'status') {
      cmp = statusRank(a) - statusRank(b);
    } else {
      cmp = millis(a.lastSignInAt || a.createdAt) - millis(b.lastSignInAt || b.createdAt);
    }
    if (cmp !== 0) return cmp * dir;
    return millis(b.lastSignInAt || b.createdAt) - millis(a.lastSignInAt || a.createdAt);
  });

  const pageSize = Math.max(1, Math.min(100, Number(limit) || 25));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIdx = (safePage - 1) * pageSize;

  return {
    total: mapped.length,
    filtered: filtered.length,
    page: safePage,
    pageSize,
    totalPages,
    sort,
    order,
    counts: {
      all: mapped.length,
      verified: mapped.filter(u => u.emailVerified).length,
      anonymous: mapped.filter(u => u.isAnonymous).length,
      paid: mapped.filter(u => u.hasPaid).length,
      disabled: mapped.filter(u => u.disabled).length,
      admin: mapped.filter(u => u.isAdmin || u.isSuperAdmin).length,
    },
    users: filtered.slice(startIdx, startIdx + pageSize),
  };
}

async function loadAdmins(firebaseAuth) {
  const users = await listAllUsers(firebaseAuth);
  return users
    .filter(hasAdminClaim)
    .map(u => ({
      uid: u.uid,
      email: u.email || null,
      displayName: u.displayName || null,
      disabled: u.disabled === true,
      emailVerified: u.emailVerified === true,
      isAdmin: true,
      isSuperAdmin: hasSuperAdminClaim(u),
      lastSignInAt: u.metadata && u.metadata.lastSignInTime || null,
    }))
    .sort((a, b) => Number(b.isSuperAdmin) - Number(a.isSuperAdmin) || String(a.email || '').localeCompare(String(b.email || '')));
}

async function loadAuditLogs(db, { limit }) {
  const snap = await db.collection('admin_audit_logs')
    .orderBy('createdAt', 'desc')
    .limit(limit)
    .get();
  return docs(snap).map(row => ({
    id: row.id,
    adminUid: row.adminUid || null,
    action: row.action || null,
    targetUid: row.targetUid || null,
    detail: row.detail ? clean(row.detail) : null,
    createdAt: clean(row.createdAt),
  }));
}

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router = express.Router();
  const sessionAuth = opts.sessionAuth || makeSessionAuthMiddleware(db, opts);
  const requireAdmin = opts.requireAdmin || makeRequireAdminMiddleware(firebaseAuth);
  const requireSuperAdmin = opts.requireSuperAdmin || makeRequireSuperAdminMiddleware(firebaseAuth);
  const audit = opts.audit || (event => recordAdminRead(db, event));
  const services = {
    customer: opts.loadCustomer || (input => loadCustomer(db, firebaseAuth, input)),
    users: opts.loadUsers || (input => loadUsersList(db, firebaseAuth, input)),
    purchases: opts.loadPurchases || (input => loadPurchases(db, input)),
    promos: opts.loadPromos || (input => loadPromos(db, input)),
    metrics: opts.loadMetrics || (() => loadMetrics(db, firebaseAuth)),
    traffic: opts.loadTraffic || (input => loadTrafficReport(db, { ...input, firebaseAuth })),
    admins: opts.loadAdmins || (() => loadAdmins(firebaseAuth)),
    auditLogs: opts.loadAuditLogs || (input => loadAuditLogs(db, input)),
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
      isAdmin: true,
      isSuperAdmin: hasSuperAdminClaim(req.adminUser),
    });
  });

  router.get('/admin/traffic', async (req, res) => {
    const days = parseDays(req.query.days);
    if (!days) return res.status(400).json({ error: 'INVALID_DAYS' });
    const traffic = await services.traffic({ days });
    await audit({ adminUid: req.auth.uid, action: 'traffic.read', detail: { days } });
    return res.json(traffic);
  });

  router.get('/admin/users', async (req, res) => {
    const limit = parseLimit(req.query.limit, 25);
    if (!limit) return res.status(400).json({ error: 'INVALID_LIMIT' });
    const page = parsePage(req.query.page, 1);
    if (!page) return res.status(400).json({ error: 'INVALID_PAGE' });
    const filter = typeof req.query.filter === 'string' ? req.query.filter.trim().toLowerCase() : 'all';
    if (!['all', 'verified', 'anonymous', 'paid', 'disabled', 'admin'].includes(filter)) {
      return res.status(400).json({ error: 'INVALID_FILTER' });
    }
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'lastSignIn';
    if (!['lastSignIn', 'created', 'email', 'status'].includes(sort)) {
      return res.status(400).json({ error: 'INVALID_SORT' });
    }
    const order = typeof req.query.order === 'string' ? req.query.order.trim().toLowerCase() : 'desc';
    if (!['asc', 'desc'].includes(order)) {
      return res.status(400).json({ error: 'INVALID_ORDER' });
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const result = await services.users({ limit, page, filter, sort, order, q });
    await audit({ adminUid: req.auth.uid, action: 'users.list', detail: { filter, sort, order, page } });
    return res.json(result);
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

  // ── Super Admin Routes ────────────────────────────────────────────────────

  router.get('/admin/admins', requireSuperAdmin, async (req, res) => {
    const admins = await services.admins();
    await audit({ adminUid: req.auth.uid, action: 'superadmin.admins.list' });
    return res.json({ admins });
  });

  router.post('/admin/admins/role', requireSuperAdmin, async (req, res) => {
    const body = req.body || {};
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = typeof body.role === 'string' ? body.role.trim() : '';
    if ((!uid && !email) || (uid && email)) {
      return res.status(400).json({ error: 'PROVIDE_EXACTLY_ONE_CUSTOMER_IDENTIFIER' });
    }
    if (!['none', 'admin', 'super_admin'].includes(role)) {
      return res.status(400).json({ error: 'INVALID_ROLE' });
    }

    let target;
    try {
      target = uid ? await firebaseAuth.getUser(uid) : await firebaseAuth.getUserByEmail(email);
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(404).json({ error: 'CUSTOMER_NOT_FOUND' });
      }
      throw err;
    }

    if (target.uid === req.auth.uid && role !== 'super_admin') {
      return res.status(400).json({ error: 'CANNOT_DEMOTE_SELF' });
    }
    if (role !== 'none' && target.disabled) {
      return res.status(409).json({ error: 'ADMIN_ACCOUNT_DISABLED' });
    }
    if (role !== 'none' && !target.emailVerified) {
      return res.status(409).json({ error: 'ADMIN_EMAIL_NOT_VERIFIED' });
    }

    const next = { ...(target.customClaims || {}) };
    if (role === 'super_admin') {
      next.isAdmin = true;
      next.isSuperAdmin = true;
    } else if (role === 'admin') {
      next.isAdmin = true;
      delete next.isSuperAdmin;
    } else {
      delete next.isAdmin;
      delete next.isSuperAdmin;
    }

    await firebaseAuth.setCustomUserClaims(target.uid, next);
    await audit({
      adminUid: req.auth.uid,
      action: 'superadmin.role.update',
      targetUid: target.uid,
      detail: { role },
    });

    return res.json({
      ok: true,
      uid: target.uid,
      email: target.email || null,
      isAdmin: next.isAdmin === true,
      isSuperAdmin: next.isSuperAdmin === true,
    });
  });

  router.post('/admin/promos/:codeHash/status', requireSuperAdmin, async (req, res) => {
    const codeHash = String(req.params.codeHash || '').trim();
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    if (!/^[a-f0-9]{16,128}$/i.test(codeHash)) {
      return res.status(400).json({ error: 'INVALID_PROMO_ID' });
    }
    if (status !== 'active' && status !== 'disabled') {
      return res.status(400).json({ error: 'INVALID_PROMO_STATUS' });
    }

    const ref = db.collection('promo_codes').doc(codeHash);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'PROMO_NOT_FOUND' });

    const beforeStatus = snap.data().status || null;
    await ref.update({ status, updatedAt: new Date() });
    await audit({
      adminUid: req.auth.uid,
      action: 'superadmin.promo.status',
      detail: { codeRef: codeHash.slice(0, 12), beforeStatus, afterStatus: status },
    });

    return res.json({ ok: true, id: codeHash, status });
  });

  router.post('/admin/customer/:uid/disable', requireSuperAdmin, async (req, res) => {
    const targetUid = String(req.params.uid || '').trim();
    const disabled = req.body?.disabled;
    if (!targetUid || typeof disabled !== 'boolean') {
      return res.status(400).json({ error: 'INVALID_INPUT' });
    }
    if (targetUid === req.auth.uid) {
      return res.status(400).json({ error: 'CANNOT_DISABLE_SELF' });
    }

    let target;
    try {
      target = await firebaseAuth.getUser(targetUid);
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(404).json({ error: 'CUSTOMER_NOT_FOUND' });
      }
      throw err;
    }

    if (disabled && hasSuperAdminClaim(target)) {
      return res.status(403).json({ error: 'CANNOT_DISABLE_SUPER_ADMIN' });
    }

    await firebaseAuth.updateUser(targetUid, { disabled });
    if (disabled && typeof firebaseAuth.revokeRefreshTokens === 'function') {
      await firebaseAuth.revokeRefreshTokens(targetUid).catch(() => {});
    }
    await audit({
      adminUid: req.auth.uid,
      action: disabled ? 'superadmin.customer.disable' : 'superadmin.customer.enable',
      targetUid,
    });

    return res.json({ ok: true, uid: targetUid, disabled });
  });

  router.delete('/admin/customer/:uid', requireSuperAdmin, async (req, res) => {
    const targetUid = String(req.params.uid || '').trim();
    if (!targetUid) {
      return res.status(400).json({ error: 'INVALID_INPUT' });
    }
    if (targetUid === req.auth.uid) {
      return res.status(400).json({ error: 'CANNOT_DELETE_SELF' });
    }

    let target;
    try {
      target = await firebaseAuth.getUser(targetUid);
    } catch (err) {
      if (err && err.code === 'auth/user-not-found') {
        return res.status(404).json({ error: 'CUSTOMER_NOT_FOUND' });
      }
      throw err;
    }

    if (hasSuperAdminClaim(target)) {
      return res.status(403).json({ error: 'CANNOT_DELETE_SUPER_ADMIN' });
    }

    await firebaseAuth.deleteUser(targetUid);
    await cleanupDeletedUserFirestore(db, targetUid);
    await audit({
      adminUid: req.auth.uid,
      action: 'superadmin.customer.delete',
      targetUid,
      detail: { email: target.email || null },
    });

    return res.json({ ok: true, uid: targetUid, deleted: true });
  });

  router.get('/admin/audit-logs', requireSuperAdmin, async (req, res) => {
    const limit = parseLimit(req.query.limit);
    if (!limit) return res.status(400).json({ error: 'INVALID_LIMIT' });
    const logs = await services.auditLogs({ limit });
    return res.json({ logs });
  });

  return router;
}

module.exports = {
  makeRouter,
  clean,
  parseLimit,
  parseDays,
  loadCustomer,
  loadUsersList,
  loadPurchases,
  loadPromos,
  loadMetrics,
  loadAdmins,
  loadAuditLogs,
};
