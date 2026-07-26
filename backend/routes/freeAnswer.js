'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const {
  claimFreeSlot,
  finalizeFreeAnswer,
  failFreeAnswer,
} = require('../services/freeAnswerService');
const { getOrGenerateReadingBundle } = require('../services/readingBundleService');

/**
 * Factory — injects db, firebaseAuth, and callDeepSeekForQuestion for testability.
 *
 * Routes:
 *   POST /profiles/:profileId/free-answer
 *     Body: { qId, lang? }  lang: 'vi' (default) | 'en' — only affects a
 *       brand-new generation; an already-cached answer for this qId is
 *       returned as-is regardless of lang (per-language caching is a
 *       follow-up, not yet built — see deepseekService.js's langInstruction).
 *     200 { status:'done', answer }               — answer ready (first call or cached)
 *     202 { status:'processing', retryAfter:3 }   — another request in flight; poll
 *     409 { error:'WRONG_QUESTION', lockedQId }   — slot locked to a different qId
 *     409 { error:'FREE_ANSWER_ALREADY_USED' }    — account already used its free answer on another profile
 *     409 { error:'EXHAUSTED', lastError }         — max attempts reached
 *     403 { error:'FORBIDDEN' }                   — profile not owned by caller
 *     403 { error:'EMAIL_VERIFICATION_REQUIRED' } — anonymous account; must verify (Google/email) first
 *     409 { error:'FREE_ANSWER_IP_LIMIT' }       — this network already used its daily free answer
 *     404 { error:'QUESTION_NOT_FOUND' }          — unknown or inactive qId
 *     502 { error:'AI_TIMEOUT'|'AI_ERROR' }       — AI call failed; slot marked failed
 */
function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion, callDeepSeekForReadingBundle, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const rateLimiters   = opts.rateLimiters ?? [];
  // Production supplies this (server.js) — verified Google/email identity is
  // the real anti-farming gate; the IP claim below is defense in depth on
  // top of it, not a substitute (an IP-only limit blocks unrelated users
  // sharing one address and doesn't stop one person reusing incognito
  // windows). Optional here only so unit tests can omit it freely.
  const optionalGuards = opts.requireVerifiedIdentity ? [opts.requireVerifiedIdentity] : [];
  const getIpClaimId   = opts.getIpClaimId ?? (() => null);
  const checkOwnership = makeOwnershipChecker(db);

  router.post('/profiles/:profileId/free-answer', sessionAuth, ...rateLimiters, ...optionalGuards, async (req, res) => {
    const { profileId } = req.params;
    const { qId, lang }  = req.body || {};
    const uid           = req.auth.uid;
    const answerLang     = lang === 'en' ? 'en' : 'vi';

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

      const { outcome, claimId, freeSlot, answer } = await claimFreeSlot(
        db, uid, profileId, qId, { ipClaimId: getIpClaimId(req) },
      );

      if (outcome === 'IP_LIMIT') {
        return res.status(409).json({ error: 'FREE_ANSWER_IP_LIMIT' });
      }
      if (outcome === 'ACCOUNT_LIMIT') {
        return res.status(409).json({ error: 'FREE_ANSWER_ALREADY_USED' });
      }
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
        let text;
        if (callDeepSeekForReadingBundle) {
          const bundle = await getOrGenerateReadingBundle(
            db, uid, profileId, profileData, answerLang, callDeepSeekForReadingBundle,
          );
          if (bundle.status === 'processing') {
            res.set('Retry-After', '3');
            return res.status(202).json({ status:'processing', retryAfter:3 });
          }
          text = bundle.answers[qId];
        } else {
          // Compatibility path for isolated route tests and old deployments.
          text = await callDeepSeekForQuestion(question, profileData, answerLang);
        }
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
