'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { consumeQuota, releaseQuota } = require('../services/subscriptionService');

// Nhà + Đất share ONE combined monthly quota pool (phongthuy.monthly product).
const SUBSCRIPTION_KEY = 'phongthuy';

const DIRECTIONS = ['BẮC','ĐÔNG BẮC','ĐÔNG','ĐÔNG NAM','NAM','TÂY NAM','TÂY','TÂY BẮC'];
function headingToDirectionName(heading) {
  return DIRECTIONS[Math.round(((heading % 360) + 360) % 360 / 45) % 8];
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
 * factories), and the land/house analysis services for testability.
 *
 * Gates the two AI-cost routes behind session auth + a monthly quota
 * (subscriptionService.consumeQuota, key 'phongthuy', shared by both Nhà and
 * Đất). `/api/land/geometry` (instant, no AI call) stays ungated in
 * server.js — only the DeepSeek-calling routes live here.
 *
 * Quota is consumed only once request-body validation has already passed
 * (so a malformed request never burns a scarce monthly slot), and released
 * again if the AI call fails afterward — same "claim before, release on
 * failure" pattern as routes/iching.js's daily-limit doc.
 *
 * Supersedes this project's earlier boolean-entitlement gate
 * (phongthuy.nha.full / phongthuy.dat.full, account-scoped, unlock-forever)
 * — see products-v1.json, where those two products are now status:"disabled".
 *
 * Routes:
 *   POST /land/analyze
 *     Body: { polygon, heading, elevationGrid?, hasShaChi?, nearbyFeatures?, surveyAnswers?, ownerInfo? }
 *     200 { success:true, data:{ geometry, directionName, directionInfo, reading } }
 *     400 { success:false, message }
 *     401 { error:'MISSING_TOKEN'|'INVALID_TOKEN'|... }               ← sessionAuth
 *     403 { error:'SUBSCRIPTION_REQUIRED'|'QUOTA_EXCEEDED' }
 *     500 { success:false, message }
 *   POST /house/analyze
 *     Body: { heading, buildingType, floors?, staircasePosition?, ownerBirthYear?, ownerGender?, purpose? }
 *     200 { success:true, analysis, dirInfo }
 *     400/401/403/500 — same shape as above
 */
function makeRouter({
  db,
  firebaseAuth,
  analyzeLandGeometry,
  callDeepSeekLand,
  DIRECTION_MEANINGS,
  callDeepSeekHouse,
  headingToDirection,
  DIRECTION_INFO,
  opts = {},
}) {
  const router      = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  router.post('/land/analyze', sessionAuth, async (req, res) => {
    const uid = req.auth.uid;
    try {
      const { polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers, ownerInfo } = req.body || {};
      if (!Array.isArray(polygon) || polygon.length < 3) return res.status(400).json({ success: false, message: 'Cần ít nhất 3 điểm GPS cho polygon' });
      const numericHeading = Number(heading);
      if (heading === undefined || heading === null || heading === '' || !Number.isFinite(numericHeading)) {
        return res.status(400).json({ success: false, message: 'Thiếu heading hợp lệ' });
      }

      const quota = await consumeQuota(db, uid, SUBSCRIPTION_KEY, new Date());
      if (!quota.allowed) {
        return res.status(403).json({ error: quotaErrorCode(quota.reason) });
      }

      try {
        const directionName = headingToDirectionName(numericHeading);
        const geometry = analyzeLandGeometry({ polygon, heading: numericHeading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers });

        const reading = await callDeepSeekLand({
          heading: numericHeading, directionName,
          geometry: geometry.geometry,
          elevationPatterns: geometry.elevationPatterns,
          shaChiFactors: geometry.shaChiFactors,
          surveyAnswers: surveyAnswers || {},
          ownerInfo: ownerInfo || {},
          score: geometry.score,
          grade: geometry.grade,
          gradeLabel: geometry.gradeLabel,
          rawScores: geometry.rawScores,
        });

        return res.json({
          success: true,
          data: { geometry, directionName, directionInfo: DIRECTION_MEANINGS[directionName], reading },
        });
      } catch (innerErr) {
        await releaseQuota(db, uid, SUBSCRIPTION_KEY).catch(() => {});
        throw innerErr;
      }
    } catch (e) {
      console.error('❌ Land analyze error:', e.message);
      res.status(500).json({ success: false, message: 'Lỗi phân tích phong thủy đất.' });
    }
  });

  router.post('/house/analyze', sessionAuth, async (req, res) => {
    const uid = req.auth.uid;
    try {
      const { heading, buildingType, floors, staircasePosition, ownerBirthYear, ownerGender, purpose } = req.body || {};
      const numericHeading = Number(heading);
      if (heading === undefined || heading === null || heading === '' || !Number.isFinite(numericHeading)) {
        return res.status(400).json({ success: false, message: 'Thiếu heading hợp lệ' });
      }
      if (!buildingType || typeof buildingType !== 'string') return res.status(400).json({ success: false, message: 'Thiếu buildingType' });

      const quota = await consumeQuota(db, uid, SUBSCRIPTION_KEY, new Date());
      if (!quota.allowed) {
        return res.status(403).json({ error: quotaErrorCode(quota.reason) });
      }

      try {
        const dirName = headingToDirection(numericHeading);
        const dirInfo = DIRECTION_INFO[dirName];

        const analysis = await callDeepSeekHouse({ heading: numericHeading, buildingType, floors, staircasePosition, ownerBirthYear, ownerGender, purpose });

        return res.json({
          success: true,
          analysis,
          dirInfo: { ...dirInfo, trachName: dirInfo?.trigram?.replace(/\s*☵|☶|☳|☴|☲|☷|☱|☰/, '').trim() + ' Trạch', trigram: dirInfo?.trigram },
        });
      } catch (innerErr) {
        await releaseQuota(db, uid, SUBSCRIPTION_KEY).catch(() => {});
        throw innerErr;
      }
    } catch (e) {
      console.error('❌ House analyze error:', e.message);
      res.status(500).json({ success: false, message: 'Lỗi phân tích phong thủy nhà.' });
    }
  });

  return router;
}

module.exports = { makeRouter };
