'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const { checkEntitlement }     = require('../services/entitlementService');
const { getSubscription, consumeQuota, releaseQuota } = require('../services/subscriptionService');
const { writeGrants } = require('../services/grantService');
const { getOrGenerateReadingBundle, BUNDLE_IDS } = require('../services/readingBundleService');
const {
  evaluatePaidState,
  claimPaidSlot,
  finalizePaidAnswer,
  failPaidAnswer,
} = require('../services/paidAnswerService');

// Distinct from tuviProfiles.js's SUBSCRIPTION_KEY = 'tuvi' (limits NEW
// PROFILE creation to 4/month under the old tuvi.monthly product) — that is
// a different quota for a different action. Reusing the same key here would
// silently merge "profiles created" and "answers generated" into one counter.
const TUVI_SUBSCRIPTION_KEY = 'tuvi_answers';
const PROFILE_SUBSCRIPTION_KEY = 'tuvi';

function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

// Evaluates profile-scoped `tuvi.questions.full` entitlements while ensuring
// that subscription-derived grants (source === 'subscription') never outlive
// an expired subscription — even for legacy docs written with expiresAt: null.
// Permanent one-time purchases (stripe/zalopay/bank_qr) and promotions remain
// permanently valid as designed.
async function checkActiveProfileEntitlement(db, uid, profileId, { hasActiveSubscription = false } = {}) {
  const snapshot = await db
    .collection(`users/${uid}/entitlements`)
    .where('capability', '==', 'tuvi.questions.full')
    .where('scopeType', '==', 'profile')
    .where('scopeId', '==', profileId)
    .where('status', '==', 'active')
    .get();

  const now = Date.now();
  let seenExpired = false;
  let seenNotYetValid = false;

  for (const doc of snapshot.docs) {
    const e = doc.data();
    if (e.status !== 'active') continue;

    const validFromMs = toMs(e.validFrom);
    const expiresAtMs = toMs(e.expiresAt);

    if (validFromMs !== null && validFromMs > now) { seenNotYetValid = true; continue; }
    if (expiresAtMs !== null && expiresAtMs <= now) { seenExpired = true; continue; }
    if (e.source === 'subscription' && expiresAtMs === null && !hasActiveSubscription) {
      seenExpired = true;
      continue;
    }

    return { granted: true };
  }

  if (seenExpired) return { granted: false, reason: 'EXPIRED' };
  if (seenNotYetValid) return { granted: false, reason: 'NOT_YET_VALID' };
  return { granted: false, reason: 'NOT_FOUND' };
}

async function grantProfileFromSubscription(db, uid, profileId, consumeProfileQuota, expiresAt = null) {
  const existing = await checkActiveProfileEntitlement(db, uid, profileId, { hasActiveSubscription: true });
  if (existing.granted) return { granted:true, alreadyGranted:true };
  if (consumeProfileQuota) {
    const quota = await consumeQuota(db, uid, PROFILE_SUBSCRIPTION_KEY);
    if (!quota.allowed) return { granted:false, reason:quota.reason };
  }
  try {
    // Recheck after quota claim to avoid writing duplicate grants when two
    // question taps race. A duplicate quota unit is returned immediately.
    const raced = await checkActiveProfileEntitlement(db, uid, profileId, { hasActiveSubscription: true });
    if (raced.granted) {
      if (consumeProfileQuota) await releaseQuota(db, uid, PROFILE_SUBSCRIPTION_KEY).catch(() => {});
      return { granted:true, alreadyGranted:true };
    }
    const now = new Date();
    await db.runTransaction(async tx => {
      writeGrants(tx, db, uid, `bundle-profile-${profileId}`, 'subscription',
        [{ capability:'tuvi.questions.full', scopeType:'profile', scopeParam:'profileId' }],
        { profileId, uid }, now, { expiresAt });
    });
    return { granted:true, alreadyGranted:false };
  } catch (error) {
    if (consumeProfileQuota) await releaseQuota(db, uid, PROFILE_SUBSCRIPTION_KEY).catch(() => {});
    throw error;
  }
}

/**
 * Factory — injects db, firebaseAuth, and callDeepSeekForQuestion for testability.
 *
 * Routes:
 *   POST /profiles/:profileId/question-answer
 *     Body: { qId }
 *     200 { status:'done', answer:{ qId, text, analysisAsOf }, source:'free'|'paid' }
 *     202 { status:'processing', retryAfter:3 }
 *     400 { error:'MISSING_QID' }
 *     401 { error:'MISSING_TOKEN'|'INVALID_TOKEN' }
 *     403 { error:'ENTITLEMENT_REQUIRED'|'ENTITLEMENT_EXPIRED'|'ENTITLEMENT_NOT_YET_VALID' }
 *     403 { error:'QUOTA_EXCEEDED' }              — bundle subscriber, monthly answer quota used up
 *     404 { error:'PROFILE_NOT_FOUND'|'QUESTION_NOT_FOUND' }
 *     409 { error:'AI_RETRY_EXHAUSTED', lastError }
 *     502 { error:'AI_TIMEOUT'|'AI_ERROR' }
 */
function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion, callDeepSeekForReadingBundle, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership = makeOwnershipChecker(db);

  router.post('/profiles/:profileId/question-answer', sessionAuth, async (req, res) => {
    const { profileId } = req.params;
    const { qId, lang }  = req.body || {};
    const uid           = req.auth.uid;
    // lang only affects a brand-new generation — an already-cached answer
    // for this qId returns as-is regardless (per-language caching is a
    // follow-up; see freeAnswer.js's matching note).
    const answerLang     = lang === 'en' ? 'en' : 'vi';

    try {
      // 1. Body validation (cheap — before any Firestore reads)
      if (!qId || typeof qId !== 'string' || !qId.trim()) {
        return res.status(400).json({ error: 'MISSING_QID' });
      }

      // 2. Ownership → 404 (hides whether profile exists for other users)
      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(404).json({ error: 'PROFILE_NOT_FOUND' });

      // 3. Question lookup — promptHint never sent to client
      const questionSnap = await db.collection('preset_questions').doc(qId).get();
      if (!questionSnap.exists || !questionSnap.data().active) {
        return res.status(404).json({ error: 'QUESTION_NOT_FOUND' });
      }
      const question = questionSnap.data();

      // 4. Access check: EITHER the legacy permanent boolean grant (old
      // one-time tuvi.questions.full purchases, and the NOPAY9 internal
      // code — unlimited, never quota-metered) OR an active bundle
      // subscription with its monthly answer quota not yet fully spent.
      // Quota is not consumed here — only at step 7, when a genuinely NEW
      // answer is about to be claimed (cache hits below cost nothing).
      const [profileSub, legacySub] = await Promise.all([
        getSubscription(db, uid, PROFILE_SUBSCRIPTION_KEY),
        getSubscription(db, uid, TUVI_SUBSCRIPTION_KEY),
      ]);
      const hasActiveSubscription = Boolean(profileSub.isActive || legacySub.isActive);
      let ent = await checkActiveProfileEntitlement(db, uid, profileId, { hasActiveSubscription });
      let usingSubscriptionQuota = false;
      if (!ent.granted) {
        if (profileSub.isActive && callDeepSeekForReadingBundle) {
          const grant = await grantProfileFromSubscription(
            db, uid, profileId, true, profileSub.data?.currentPeriodEnd || null,
          );
          if (!grant.granted) return res.status(403).json({ error:grant.reason === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'ENTITLEMENT_REQUIRED' });
          ent = { granted:true };
        } else if (legacySub.isActive && callDeepSeekForReadingBundle) {
          // Existing subscribers bought the previous 10-answer wording. Give
          // the current profile its complete bundle during the transition.
          await grantProfileFromSubscription(
            db, uid, profileId, false, legacySub.data?.currentPeriodEnd || null,
          );
          ent = { granted:true };
        } else if (!legacySub.isActive) {
          const codeMap = {
            EXPIRED:       'ENTITLEMENT_EXPIRED',
            NOT_YET_VALID: 'ENTITLEMENT_NOT_YET_VALID',
            NOT_FOUND:     'ENTITLEMENT_REQUIRED',
          };
          return res.status(403).json({ error: codeMap[ent.reason] ?? 'ENTITLEMENT_REQUIRED' });
        } else {
          // Legacy/test path: meter individual new answers as before.
          usingSubscriptionQuota = true;
        }
      }

      // Production two-call path: all eight full sections come from one
      // cached bundle. No per-question DeepSeek call and no per-answer quota.
      if (callDeepSeekForReadingBundle && ent.granted) {
        const profileSnap = await db.collection('users').doc(uid).collection('profiles').doc(profileId).get();
        const bundle = await getOrGenerateReadingBundle(
          db, uid, profileId, profileSnap.data() || {}, answerLang, callDeepSeekForReadingBundle,
        );
        if (bundle.status === 'processing') {
          res.set('Retry-After', '3');
          return res.status(202).json({ status:'processing', retryAfter:3 });
        }
        return res.json({ status:'done', answer:{ qId, text:bundle.answers[qId], analysisAsOf:new Date() }, source:'paid', bundleReady:true });
      }

      // 5. Free-answer cache (always serve if present — free slot counts as a cached answer)
      const freeSnap = await db
        .collection('users').doc(uid)
        .collection('profiles').doc(profileId)
        .collection('answers').doc(`free_${qId}`)
        .get();
      if (freeSnap.exists && freeSnap.data().text) {
        const fa = freeSnap.data();
        return res.json({
          status: 'done',
          answer: { qId, text: fa.text, analysisAsOf: fa.analysisAsOf },
          source: 'free',
        });
      }

      // 6. Paid answer state — evaluate current slot
      const paidSnap = await db
        .collection('users').doc(uid)
        .collection('profiles').doc(profileId)
        .collection('answers').doc(qId)
        .get();
      const paidData    = paidSnap.exists ? paidSnap.data() : null;
      const now         = new Date();
      const stateResult = evaluatePaidState(paidData, now);

      if (stateResult.state === 'DONE') {
        return res.json({
          status: 'done',
          answer: { qId, text: paidData.text, analysisAsOf: paidData.analysisAsOf },
          source: 'paid',
        });
      }
      if (stateResult.state === 'PROCESSING') {
        res.set('Retry-After', '3');
        return res.status(202).json({ status: 'processing', retryAfter: 3 });
      }
      if (stateResult.state === 'EXHAUSTED') {
        return res.status(409).json({ error: 'AI_RETRY_EXHAUSTED', lastError: stateResult.lastError });
      }

      // 6.5 A genuinely NEW answer is about to be generated — this is the
      // one point that actually costs an AI call, so quota (if this request
      // is relying on the subscription rather than a permanent grant) is
      // consumed here, not at step 4. Released below if the AI call fails.
      if (usingSubscriptionQuota) {
        const quota = await consumeQuota(db, uid, TUVI_SUBSCRIPTION_KEY);
        if (!quota.allowed) {
          return res.status(403).json({ error: 'QUOTA_EXCEEDED' });
        }
      }

      // 7. Claim slot (UNCLAIMED or RETRY)
      const claimResult = await claimPaidSlot(db, uid, profileId, qId);
      if (!claimResult.claimed) {
        // Race: another request claimed between our read and transaction —
        // give back the quota unit consumed above, the OTHER request's own
        // pass through this same code already consumed one for real.
        if (usingSubscriptionQuota) await releaseQuota(db, uid, TUVI_SUBSCRIPTION_KEY).catch(() => {});
        res.set('Retry-After', '3');
        return res.status(202).json({ status: 'processing', retryAfter: 3 });
      }
      const { claimId } = claimResult;

      // 8. Profile data for AI context
      const profileSnap = await db
        .collection('users').doc(uid)
        .collection('profiles').doc(profileId)
        .get();
      const profileData = profileSnap.exists ? profileSnap.data() : {};

      // 9. Call DeepSeek synchronously (blocks ≤45 s — intentional for Cloud Run safety)
      try {
        const text = await callDeepSeekForQuestion(question, profileData, answerLang);
        const { written } = await finalizePaidAnswer(db, uid, profileId, claimId, qId, text);
        if (written) {
          return res.json({
            status: 'done',
            answer: { qId, text, analysisAsOf: new Date() },
            source: 'paid',
          });
        }
        // claimId was replaced while AI ran — tell client to poll
        res.set('Retry-After', '3');
        return res.status(202).json({ status: 'processing', retryAfter: 3 });
      } catch (err) {
        const errorCode = (err.code === 'ECONNABORTED' || (err.message || '').includes('timeout'))
          ? 'AI_TIMEOUT'
          : 'AI_ERROR';
        await failPaidAnswer(db, uid, profileId, claimId, qId, errorCode).catch(() => {});
        if (usingSubscriptionQuota) await releaseQuota(db, uid, TUVI_SUBSCRIPTION_KEY).catch(() => {});
        return res.status(502).json({ error: errorCode });
      }

    } catch (err) {
      console.error('[question-answer]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  // Paid/granted profiles can fetch the complete cached reading in one call.
  // Full text is never returned to anonymous preview clients.
  router.get('/profiles/:profileId/reading-bundle', sessionAuth, async (req, res) => {
    const { profileId } = req.params;
    const uid = req.auth.uid;
    try {
      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(404).json({ error:'PROFILE_NOT_FOUND' });
      const [profileSub, legacySub] = await Promise.all([
        getSubscription(db, uid, PROFILE_SUBSCRIPTION_KEY),
        getSubscription(db, uid, TUVI_SUBSCRIPTION_KEY),
      ]);
      const ent = await checkActiveProfileEntitlement(db, uid, profileId, {
        hasActiveSubscription: Boolean(profileSub.isActive || legacySub.isActive),
      });
      if (!ent.granted) {
        return res.status(403).json({ error: ent.reason === 'EXPIRED' ? 'ENTITLEMENT_EXPIRED' : 'ENTITLEMENT_REQUIRED' });
      }
      const snap = await db.collection('users').doc(uid).collection('profiles').doc(profileId).get();
      const bundle = snap.data()?.readingBundle;
      if (bundle?.status !== 'done' || !bundle.answers) return res.status(409).json({ error:'BUNDLE_NOT_READY' });
      return res.json({ answers:Object.fromEntries(BUNDLE_IDS.map(id => [id, bundle.answers[id]])), generatedAt:bundle.generatedAt || null });
    } catch (error) {
      console.error('[reading-bundle]', error);
      return res.status(500).json({ error:'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };
