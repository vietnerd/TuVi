'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const { checkEntitlement }     = require('../services/entitlementService');
const {
  evaluatePaidState,
  claimPaidSlot,
  finalizePaidAnswer,
  failPaidAnswer,
} = require('../services/paidAnswerService');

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
 *     404 { error:'PROFILE_NOT_FOUND'|'QUESTION_NOT_FOUND' }
 *     409 { error:'AI_RETRY_EXHAUSTED', lastError }
 *     502 { error:'AI_TIMEOUT'|'AI_ERROR' }
 */
function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership = makeOwnershipChecker(db);

  router.post('/profiles/:profileId/question-answer', sessionAuth, async (req, res) => {
    const { profileId } = req.params;
    const { qId }       = req.body || {};
    const uid           = req.auth.uid;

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

      // 4. Entitlement check: one active grant matching capability + profile scope is enough
      const ent = await checkEntitlement(db, uid, 'tuvi.questions.full', 'profile', profileId);
      if (!ent.granted) {
        const codeMap = {
          EXPIRED:       'ENTITLEMENT_EXPIRED',
          NOT_YET_VALID: 'ENTITLEMENT_NOT_YET_VALID',
          NOT_FOUND:     'ENTITLEMENT_REQUIRED',
        };
        return res.status(403).json({ error: codeMap[ent.reason] ?? 'ENTITLEMENT_REQUIRED' });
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

      // 7. Claim slot (UNCLAIMED or RETRY)
      const claimResult = await claimPaidSlot(db, uid, profileId, qId);
      if (!claimResult.claimed) {
        // Race: another request claimed between our read and transaction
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
        const text = await callDeepSeekForQuestion(question, profileData);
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
        return res.status(502).json({ error: errorCode });
      }

    } catch (err) {
      console.error('[question-answer]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };
