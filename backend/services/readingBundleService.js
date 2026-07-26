'use strict';

const { randomUUID } = require('node:crypto');

const BUNDLE_IDS = ['q_overview','q_career','q_wealth','q_romance','q_fortune','q_growth','q_relations','q_action'];
const LOCK_MS = 3 * 60 * 1000;

function toMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return Number(value) || 0;
}

function validAnswers(answers) {
  return answers && BUNDLE_IDS.every(id => typeof answers[id] === 'string' && answers[id].trim());
}

async function getOrGenerateReadingBundle(db, uid, profileId, profileData, lang, generateFn, now = new Date()) {
  const profileRef = db.collection('users').doc(uid).collection('profiles').doc(profileId);
  const claimId = randomUUID();
  let cached = null;
  let claimed = false;

  await db.runTransaction(async tx => {
    const snap = await tx.get(profileRef);
    if (!snap.exists) {
      const error = new Error('PROFILE_NOT_FOUND'); error.code = 'PROFILE_NOT_FOUND'; throw error;
    }
    const bundle = snap.data().readingBundle;
    if (bundle?.status === 'done' && validAnswers(bundle.answers)) {
      cached = bundle.answers;
      return;
    }
    if (bundle?.status === 'generating' && toMs(bundle.startedAt) > now.getTime() - LOCK_MS) return;
    tx.update(profileRef, { readingBundle:{ status:'generating', claimId, startedAt:now, lang:lang === 'en' ? 'en' : 'vi' } });
    claimed = true;
  });

  if (cached) return { status:'done', answers:cached, cached:true };
  if (!claimed) return { status:'processing', retryAfter:3 };

  try {
    const answers = await generateFn(profileData, lang);
    if (!validAnswers(answers)) throw Object.assign(new Error('INVALID_READING_BUNDLE'), { code:'INVALID_READING_BUNDLE' });
    let written = false;
    await db.runTransaction(async tx => {
      const snap = await tx.get(profileRef);
      if (snap.data()?.readingBundle?.claimId !== claimId) return;
      tx.update(profileRef, { readingBundle:{ status:'done', answers, generatedAt:new Date(), lang:lang === 'en' ? 'en' : 'vi' } });
      written = true;
    });
    return written ? { status:'done', answers, cached:false } : { status:'processing', retryAfter:3 };
  } catch (error) {
    await db.runTransaction(async tx => {
      const snap = await tx.get(profileRef);
      if (snap.data()?.readingBundle?.claimId !== claimId) return;
      tx.update(profileRef, { readingBundle:{ status:'failed', lastError:error.code || 'AI_ERROR', failedAt:new Date(), lang:lang === 'en' ? 'en' : 'vi' } });
    }).catch(() => {});
    throw error;
  }
}

module.exports = { BUNDLE_IDS, validAnswers, getOrGenerateReadingBundle };
