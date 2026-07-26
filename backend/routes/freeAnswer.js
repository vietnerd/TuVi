'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const {
  claimFreeSlot,
  finalizeFreeAnswer,
  failFreeAnswer,
} = require('../services/freeAnswerService');

/**
 * Factory — injects db, firebaseAuth, and callDeepSeekForQuestion for testability.
 *
 * Routes:
 *   POST /profiles/:profileId/free-answer
 *     Body: { qId }
 *     200 { status:'done', answer }               — answer ready (first call or cached)
 *     202 { status:'processing', retryAfter:3 }   — another request in flight; poll
 *     409 { error:'WRONG_QUESTION', lockedQId }   — slot locked to a different qId
 *     409 { error:'EXHAUSTED', lastError }         — max attempts reached
 *     403 { error:'FORBIDDEN' }                   — profile not owned by caller
 *     404 { error:'QUESTION_NOT_FOUND' }          — unknown or inactive qId
 *     502 { error:'AI_TIMEOUT'|'AI_ERROR' }       — AI call failed; slot marked failed
 */
function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership = makeOwnershipChecker(db);

  router.post('/profiles/:profileId/free-answer', sessionAuth, async (req, res) => {
    const { profileId } = req.params;
    const { qId }       = req.body || {};
    const uid           = req.auth.uid;

    if (!qId || typeof qId !== 'string' || !qId.trim()) {
      return res.status(400).json({ error: 'MISSING_QID' });
    }

    try {
      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(403).json({ error: 'FORBIDDEN' });

      // Load question — promptHint is server-side only, never sent to client
      const questionSnap = await db.collection('preset_questions').doc(qId).get();
      if (!questionSnap.exists || !questionSnap.data().active) {
        return res.status(404).json({ error: 'QUESTION_NOT_FOUND' });
      }
      const question = questionSnap.data();

      // Load profile for AI context
      const profileSnap = await db.collection('users').doc(uid)
        .collection('profiles').doc(profileId).get();
      const profileData = profileSnap.exists ? profileSnap.data() : {};

      const { outcome, claimId, freeSlot, answer } = await claimFreeSlot(db, uid, profileId, qId);

      if (outcome === 'WRONG_QUESTION') {
        return res.status(409).json({ error: 'WRONG_QUESTION', lockedQId: freeSlot.qId });
      }
      if (outcome === 'DONE') {
        return res.json({ status: 'done', answer });
      }
      if (outcome === 'EXHAUSTED') {
        return res.status(409).json({ error: 'EXHAUSTED', lastError: freeSlot?.lastError || null });
      }
      if (outcome === 'PROCESSING' && !claimId) {
        // Another request owns this claim and is in flight — tell client to poll
        res.set('Retry-After', '3');
        return res.status(202).json({ status: 'processing', retryAfter: 3 });
      }

      // New claim (claimId set) — call AI synchronously, hold connection ≤45 s
      try {
        const text = await callDeepSeekForQuestion(question, profileData);
        const { written } = await finalizeFreeAnswer(db, uid, profileId, claimId, qId, text);
        if (written) {
          return res.json({ status: 'done', answer: { qId, text, analysisAsOf: new Date() } });
        }
        // claimId was replaced while AI was running (lease stolen) — caller should poll
        res.set('Retry-After', '3');
        return res.status(202).json({ status: 'processing', retryAfter: 3 });
      } catch (err) {
        const errorCode = (err.code === 'ECONNABORTED' || (err.message || '').includes('timeout'))
          ? 'AI_TIMEOUT'
          : 'AI_ERROR';
        await failFreeAnswer(db, uid, profileId, claimId, errorCode).catch(() => {});
        return res.status(502).json({ error: errorCode });
      }

    } catch (err) {
      console.error('[free-answer]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };
