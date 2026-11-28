'use strict';

const express = require('express');
const { randomUUID } = require('node:crypto');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');

const VALID_KINDS = new Set(['house', 'land']);

function cleanBody(body = {}) {
  const kind = String(body.kind || '').trim();
  if (!VALID_KINDS.has(kind)) return null;
  const displayName = String(body.displayName || '').trim().slice(0, 120);
  return {
    kind,
    displayName: displayName || (kind === 'house' ? 'Hồ sơ Phong Thủy Nhà' : 'Hồ sơ Phong Thủy Đất'),
    input: body.input && typeof body.input === 'object' ? body.input : {},
    result: body.result && typeof body.result === 'object' ? body.result : {},
    summary: body.summary && typeof body.summary === 'object' ? body.summary : {},
  };
}

function makeRouter({ db, opts = {} }) {
  const router = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  function ownsUser(req, res) {
    if (req.auth.uid !== req.params.userId) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return false;
    }
    return true;
  }

  router.get('/users/:userId/feng-shui-profiles', sessionAuth, async (req, res) => {
    if (!ownsUser(req, res)) return;
    try {
      const snap = await db.collection('users').doc(req.auth.uid).collection('fengShuiProfiles').get();
      const profiles = snap.docs.map(doc => {
        const data = doc.data();
        return {
          profileId: doc.id,
          kind: data.kind,
          displayName: data.displayName,
          summary: data.summary || {},
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });
      return res.json({ profiles });
    } catch (error) {
      console.error('[fengShuiProfiles] list error:', error.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  router.get('/users/:userId/feng-shui-profiles/:profileId', sessionAuth, async (req, res) => {
    if (!ownsUser(req, res)) return;
    try {
      const snap = await db.collection('users').doc(req.auth.uid).collection('fengShuiProfiles').doc(req.params.profileId).get();
      if (!snap.exists) return res.status(404).json({ error: 'NOT_FOUND' });
      return res.json({ profile: { profileId: snap.id, ...snap.data() } });
    } catch (error) {
      console.error('[fengShuiProfiles] get error:', error.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  const MAX_PROFILES_PER_USER = opts.maxProfiles ?? 50;
  const MAX_PROFILE_BYTES = opts.maxProfileBytes ?? 256 * 1024;

  router.post('/users/:userId/feng-shui-profiles', sessionAuth, async (req, res) => {
    if (!ownsUser(req, res)) return;
    const body = cleanBody(req.body);
    if (!body) return res.status(400).json({ error: 'INVALID_PROFILE' });
    if (JSON.stringify(body).length > MAX_PROFILE_BYTES) {
      return res.status(413).json({ error: 'PROFILE_TOO_LARGE' });
    }
    try {
      const colRef = db.collection('users').doc(req.auth.uid).collection('fengShuiProfiles');
      const existing = await colRef.get();
      if (existing.docs.length >= MAX_PROFILES_PER_USER) {
        return res.status(409).json({ error: 'PROFILE_LIMIT_REACHED' });
      }
      const profileId = randomUUID();
      const now = new Date();
      await colRef.doc(profileId).set({ ...body, createdAt: now, updatedAt: now });
      return res.json({ ok: true, profileId });
    } catch (error) {
      console.error('[fengShuiProfiles] create error:', error.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  router.put('/users/:userId/feng-shui-profiles/:profileId', sessionAuth, async (req, res) => {
    if (!ownsUser(req, res)) return;
    const body = cleanBody(req.body);
    if (!body) return res.status(400).json({ error: 'INVALID_PROFILE' });
    if (JSON.stringify(body).length > MAX_PROFILE_BYTES) {
      return res.status(413).json({ error: 'PROFILE_TOO_LARGE' });
    }
    try {
      const ref = db.collection('users').doc(req.auth.uid).collection('fengShuiProfiles').doc(req.params.profileId);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'NOT_FOUND' });
      await ref.update({ ...body, updatedAt: new Date() });
      return res.json({ ok: true, profileId: req.params.profileId });
    } catch (error) {
      console.error('[fengShuiProfiles] update error:', error.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, cleanBody };
