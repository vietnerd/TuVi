'use strict';

const express = require('express');
const path = require('path');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { getHexagram } = require(path.join(__dirname, '..', '..', 'frontend', 'iching', 'hexagramData.js'));

const BINARY_RE = /^[01]{6}$/;
const MAX_QUESTION_LEN = 300;
const MAX_CHANGING_LINES = 6;
const MAX_LINE_LEN = 200;

function todayStr() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

/**
 * Factory — injects db, firebaseAuth (unused directly, kept for symmetry with
 * other route factories), and callDeepSeekForIChing for testability.
 *
 * Routes:
 *   GET  /iching/status
 *     200 { canRead: boolean, date }
 *   POST /iching/interpret
 *     Body: { binary, changedBinary?, changingLines?, question }
 *     200 { status:'done', reading: {...}, primaryHex, changedHex }
 *     409 { error:'ALREADY_READ_TODAY' }
 *     400 { error:'INVALID_BINARY' | 'MISSING_QUESTION' }
 *     502 { error:'AI_ERROR' }
 */
function makeRouter({ db, callDeepSeekForIChing, opts = {} }) {
  const router = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  function dailyRef(uid) {
    return db.collection('users').doc(uid).collection('iching').doc('daily');
  }

  // Dev-only escape hatch so the daily limit doesn't block repeated local
  // testing. Never set this in a deployed .env — production keeps the real
  // 1-reading-per-day rule regardless of this file's code.
  const devUnlimited = process.env.ICHING_DEV_UNLIMITED === 'true';

  router.get('/iching/status', sessionAuth, async (req, res) => {
    try {
      if (devUnlimited) return res.json({ canRead: true, date: todayStr(), devUnlimited: true });
      const snap = await dailyRef(req.auth.uid).get();
      const used = snap.exists && snap.data().date === todayStr();
      res.json({ canRead: !used, date: todayStr() });
    } catch (err) {
      console.error('[iching/status]', err.message);
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  router.post('/iching/interpret', sessionAuth, async (req, res) => {
    const uid = req.auth.uid;
    const { binary, changedBinary, changingLines, question } = req.body || {};

    if (typeof binary !== 'string' || !BINARY_RE.test(binary)) {
      return res.status(400).json({ error: 'INVALID_BINARY' });
    }
    if (changedBinary != null && !BINARY_RE.test(changedBinary)) {
      return res.status(400).json({ error: 'INVALID_BINARY' });
    }
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'MISSING_QUESTION' });
    }
    const safeQuestion = question.trim().slice(0, MAX_QUESTION_LEN);
    const safeChangingLines = Array.isArray(changingLines)
      ? changingLines.filter(l => typeof l === 'string').slice(0, MAX_CHANGING_LINES).map(l => l.slice(0, MAX_LINE_LEN))
      : [];

    const ref = dailyRef(uid);
    const today = todayStr();

    try {
      // Atomic check-and-claim: only one reading per calendar day per user
      // (skipped entirely in dev-unlimited mode — see devUnlimited above).
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!devUnlimited && snap.exists && snap.data().date === today) {
          throw Object.assign(new Error('ALREADY_READ_TODAY'), { code: 'ALREADY_READ_TODAY' });
        }
        tx.set(ref, { date: today, updatedAt: new Date() }, { merge: true });
      });
    } catch (err) {
      if (err.code === 'ALREADY_READ_TODAY') {
        return res.status(409).json({ error: 'ALREADY_READ_TODAY' });
      }
      console.error('[iching/interpret] claim error:', err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }

    // Server looks up hexagram meaning from its own trusted data — never trusts
    // client-supplied meaning/name text directly in the DeepSeek prompt.
    const primaryHex = getHexagram(binary);
    const changedHex = changedBinary ? getHexagram(changedBinary) : null;

    try {
      const reading = await callDeepSeekForIChing({
        primaryHex,
        changedHex,
        changingLines: safeChangingLines,
        question: safeQuestion,
      });
      return res.json({ status: 'done', reading, primaryHex, changedHex });
    } catch (err) {
      console.error('[iching/interpret] AI error:', err.message);
      // Release today's claim on AI failure so a transient DeepSeek error
      // doesn't lock the user out of their one free daily reading.
      await ref.delete().catch(() => {});
      return res.status(502).json({ error: 'AI_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };
