'use strict';

const express = require('express');
const { randomUUID } = require('node:crypto');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { consumeQuota, releaseQuota } = require('../services/subscriptionService');
const { writeGrants } = require('../services/grantService');

const SUBSCRIPTION_KEY = 'tuvi'; // active bundle: 10 new full profiles/period
const GRANT_CAPABILITY = 'tuvi.questions.full';
const ZODIAC = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];

function defaultProfileName(profile = {}) {
  const parts = String(profile.birthday || '').split('-').map(Number);
  const [year, month, day] = parts;
  if (!year || !month || !day) return 'Hồ Sơ Tử Vi';
  const gender = profile.gender === 'female' ? 'Nữ' : 'Nam';
  const animal = ZODIAC[((year - 4) % 12 + 12) % 12];
  return `${gender}-Tuổi ${animal} ${day}/${month}/${year}`;
}

function quotaErrorCode(reason) {
  const codeMap = {
    NOT_SUBSCRIBED: 'SUBSCRIPTION_REQUIRED',
    EXPIRED:        'SUBSCRIPTION_REQUIRED',
    QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  };
  return codeMap[reason] ?? 'SUBSCRIPTION_REQUIRED';
}

/**
 * Factory — injects db, firebaseAuth (kept for symmetry with other route
 * factories).
 *
 * Multi-profile support for Tử Vi, gated by a monthly quota
 * (subscriptionService.consumeQuota, key 'tuvi', 10/period) instead of a
 * per-profile purchase. Each profile created under quota automatically gets
 * tuvi.questions.full granted (all 8 questions unlocked forever for that
 * profile) via the same grantService.writeGrants used by promo/checkout
 * redemption — no separate purchase per profile.
 *
 * Does NOT replace the existing singular `POST /api/users/:userId/profile`
 * (writes to profiles/current) — that route is untouched for backward
 * compatibility. This is an ADDITIONAL pair of routes for multi-profile use.
 *
 * Routes:
 *   POST /users/:userId/profiles
 *     Body: arbitrary profile fields (birthday, gender, ziweiData, ...)
 *     200 { ok:true, profileId }
 *     403 { error:'FORBIDDEN' }                              ← uid mismatch
 *     403 { error:'SUBSCRIPTION_REQUIRED'|'QUOTA_EXCEEDED' }
 *     500 { error:'INTERNAL_ERROR' }
 *   GET /users/:userId/profiles
 *     200 { profiles: [{ profileId, ...fields }] }            (excludes legacy 'current' doc)
 *     403 { error:'FORBIDDEN' }
 */
function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router      = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  router.post('/users/:userId/profiles', sessionAuth, async (req, res) => {
    const { userId } = req.params;
    const uid = req.auth.uid;
    if (uid !== userId) return res.status(403).json({ error: 'FORBIDDEN' });

    try {
      let consumedKey = SUBSCRIPTION_KEY;
      let quota = await consumeQuota(db, uid, consumedKey, new Date());
      // Active subscriptions created before the 10-profile rollout still
      // have the old tuvi_answers counter until their next renewal.
      if (!quota.allowed && quota.reason === 'NOT_SUBSCRIBED') {
        consumedKey = 'tuvi_answers';
        quota = await consumeQuota(db, uid, consumedKey, new Date());
      }
      if (!quota.allowed) {
        return res.status(403).json({ error: quotaErrorCode(quota.reason) });
      }

      try {
        const profileId  = randomUUID();
        const now        = new Date();
        const profileRef = db.collection('users').doc(uid).collection('profiles').doc(profileId);
        // freeSlot is server-managed anti-farming state — never client-writable.
        const { freeSlot: _freeSlot, readingBundle: _readingBundle, ...rawProfileBody } = req.body || {};
        const profileBody = {
          ...rawProfileBody,
          displayName: String(rawProfileBody.displayName || '').trim().slice(0, 120) || defaultProfileName(rawProfileBody),
        };

        await db.runTransaction(async (tx) => {
          tx.set(profileRef, { ...profileBody, createdAt: now, updatedAt: now });
          writeGrants(
            tx, db, uid, `subscription-${SUBSCRIPTION_KEY}-${profileId}`, 'subscription',
            [{ capability: GRANT_CAPABILITY, scopeType: 'profile', scopeParam: 'profileId' }],
            { profileId, uid },
            now,
          );
        });

        return res.json({ ok: true, profileId });
      } catch (innerErr) {
        // Creation failed after quota was already spent — give the slot back,
        // same "claim before, release on failure" pattern used elsewhere.
        await releaseQuota(db, uid, consumedKey).catch(() => {});
        throw innerErr;
      }
    } catch (err) {
      console.error('[tuviProfiles] create error:', err.message);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  router.get('/users/:userId/profiles', sessionAuth, async (req, res) => {
    const { userId } = req.params;
    const uid = req.auth.uid;
    if (uid !== userId) return res.status(403).json({ error: 'FORBIDDEN' });

    try {
      const snap = await db.collection('users').doc(uid).collection('profiles').get();
      const profiles = snap.docs
        .map(d => {
          // The full 8-section bundle is server-only paid content and is also
          // far too large for the profile switcher payload. Only expose the
          // claimed free question id (if completed) so the UI can mark which 1
          // of 8 sections was unlocked without leaking internal lease metadata.
          const { readingBundle: _readingBundle, freeSlot, ...safe } = d.data();
          const claimedFreeQId = freeSlot?.status === 'done' && freeSlot?.qId ? freeSlot.qId : null;
          return {
            profileId: d.id,
            ...safe,
            ...(claimedFreeQId ? { claimedFreeQId } : {}),
            displayName: safe.displayName || defaultProfileName(safe),
          };
        })
        .sort((a, b) => (a.profileId === 'current' ? -1 : b.profileId === 'current' ? 1 : 0));
      res.json({ profiles });
    } catch (err) {
      console.error('[tuviProfiles] list error:', err.message);
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, defaultProfileName };
