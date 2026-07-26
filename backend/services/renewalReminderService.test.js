'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const {
  isDueForRenewalReminder,
  sendRenewalReminders,
} = require('./renewalReminderService');

const NOW = new Date('2026-07-20T00:00:00Z');
const BUNDLE = 'tuviai.bundle.monthly';

function makeSub(overrides = {}) {
  return {
    productId: BUNDLE,
    status: 'active',
    periodNumber: 2,
    currentPeriodEnd: new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000), // 3 days out
    renewalReminderSentForPeriod: null,
    ...overrides,
  };
}

// ── isDueForRenewalReminder (pure) ───────────────────────────────────────────

test('due: active bundle subscription expiring within the window, not yet reminded', () => {
  assert.equal(isDueForRenewalReminder(makeSub(), { daysAhead: 5, now: NOW }), true);
});

test('not due: wrong productId (old single-key product)', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ productId: 'tuvi.monthly' }), { daysAhead: 5, now: NOW }), false);
});

test('not due: status not active (canceled)', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ status: 'canceled' }), { daysAhead: 5, now: NOW }), false);
});

test('not due: already expired (currentPeriodEnd in the past)', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ currentPeriodEnd: new Date(NOW.getTime() - 1000) }), { daysAhead: 5, now: NOW }), false);
});

test('not due: too far out — beyond the daysAhead window', () => {
  const farOut = new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000);
  assert.equal(isDueForRenewalReminder(makeSub({ currentPeriodEnd: farOut }), { daysAhead: 5, now: NOW }), false);
});

test('not due: already reminded for this exact periodNumber', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ periodNumber: 2, renewalReminderSentForPeriod: 2 }), { daysAhead: 5, now: NOW }), false);
});

test('due: reminded for a PREVIOUS period, now on a new period — reminder allowed again', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ periodNumber: 3, renewalReminderSentForPeriod: 2 }), { daysAhead: 5, now: NOW }), true);
});

test('not due: missing data', () => {
  assert.equal(isDueForRenewalReminder(null, { daysAhead: 5, now: NOW }), false);
});

test('not due: missing currentPeriodEnd', () => {
  assert.equal(isDueForRenewalReminder(makeSub({ currentPeriodEnd: null }), { daysAhead: 5, now: NOW }), false);
});

// ── sendRenewalReminders (orchestration, injectable dependencies) ───────────

function fakeRenderEmail() {
  return { subject: 'subj', html: '<p>hi</p>', text: 'hi' };
}

const preferenceStubs = {
  isMarketingSuppressed: async () => false,
  buildUnsubscribeUrls: () => ({
    pageUrl: 'https://tuviai.net/unsubscribe/?token=test',
    oneClickUrl: 'https://tuviai.net/api/email/unsubscribe?token=test',
  }),
};

test('sendRenewalReminders: sends email and marks renewalReminderSentForPeriod', async () => {
  const updates = [];
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({
      update: async (data) => { updates.push(data); },
    }) }) }) }),
  };
  const sentEmails = [];

  const result = await sendRenewalReminders(db, {
    daysAhead: 5, now: NOW,
    findCandidates: async () => [{ uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() }],
    getPayerEmail: async () => 'user@example.com',
    sendEmail: async (msg) => { sentEmails.push(msg); return { sent: true }; },
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF',
    renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });

  assert.deepEqual(result, { sent: 1, skipped: 0, failed: 0 });
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'user@example.com');
  assert.deepEqual(updates, [{ renewalReminderSentForPeriod: 2 }]);
});

test('sendRenewalReminders: no email on file → skipped, no send attempted', async () => {
  const sentEmails = [];
  const result = await sendRenewalReminders({}, {
    daysAhead: 5, now: NOW,
    findCandidates: async () => [{ uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() }],
    getPayerEmail: async () => null,
    sendEmail: async (msg) => { sentEmails.push(msg); },
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF',
    renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });

  assert.deepEqual(result, { sent: 0, skipped: 1, failed: 0 });
  assert.equal(sentEmails.length, 0);
});

test('sendRenewalReminders: one candidate failing (SendGrid error) does not stop the others', async () => {
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({
      update: async () => {},
    }) }) }) }),
  };
  const sentEmails = [];
  const result = await sendRenewalReminders(db, {
    daysAhead: 5, now: NOW,
    findCandidates: async () => [
      { uid: 'uid_bad', subscriptionKey: 'tuvi_answers', data: makeSub() },
      { uid: 'uid_good', subscriptionKey: 'tuvi_answers', data: makeSub() },
    ],
    getPayerEmail: async (uid) => `${uid}@example.com`,
    sendEmail: async (msg) => {
      if (msg.to === 'uid_bad@example.com') throw new Error('SendGrid down');
      sentEmails.push(msg);
      return { sent: true };
    },
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF',
    renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });

  assert.deepEqual(result, { sent: 1, skipped: 0, failed: 1 });
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'uid_good@example.com');
});

test('sendRenewalReminders: renew link embeds the promo code', async () => {
  let capturedArgs;
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({ update: async () => {} }) }) }) }),
  };
  await sendRenewalReminders(db, {
    daysAhead: 5, now: NOW,
    findCandidates: async () => [{ uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() }],
    getPayerEmail: async () => 'user@example.com',
    sendEmail: async () => ({ sent: true }),
    renderEmail: (args) => { capturedArgs = args; return fakeRenderEmail(); },
    promoCode: 'RENEW20OFF',
    renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });

  assert.equal(capturedArgs.renewLink, 'https://tuviai.net/app?promo=RENEW20OFF');
  assert.equal(capturedArgs.promoCode, 'RENEW20OFF');
});

test('sendRenewalReminders: bundle quota docs are grouped into one email and both marked', async () => {
  const updatedKeys = [];
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: (key) => ({
      update: async () => { updatedKeys.push(key); },
    }) }) }) }),
  };
  const sentEmails = [];
  const result = await sendRenewalReminders(db, {
    daysAhead: 5, now: NOW,
    findCandidates: async () => [
      { uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() },
      { uid: 'uid_1', subscriptionKey: 'phongthuy', data: makeSub() },
    ],
    getPayerEmail: async () => 'user@example.com',
    sendEmail: async (message) => { sentEmails.push(message); return { sent: true }; },
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF', renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });

  assert.deepEqual(result, { sent: 1, skipped: 0, failed: 0 });
  assert.equal(sentEmails.length, 1);
  assert.deepEqual(updatedKeys.sort(), ['phongthuy', 'tuvi_answers']);
});

test('sendRenewalReminders: SendGrid {sent:false} is failed and is not marked sent', async () => {
  let updates = 0;
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({
      update: async () => { updates++; },
    }) }) }) }),
  };
  const result = await sendRenewalReminders(db, {
    findCandidates: async () => [{ uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() }],
    getPayerEmail: async () => 'user@example.com',
    sendEmail: async () => ({ sent: false, reason: 'SEND_FAILED' }),
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF', renewLinkBase: 'https://tuviai.net/app',
    ...preferenceStubs,
  });
  assert.deepEqual(result, { sent: 0, skipped: 0, failed: 1 });
  assert.equal(updates, 0);
});

test('sendRenewalReminders: marketing-suppressed address is skipped', async () => {
  let sends = 0;
  const result = await sendRenewalReminders({}, {
    findCandidates: async () => [{ uid: 'uid_1', subscriptionKey: 'tuvi_answers', data: makeSub() }],
    getPayerEmail: async () => 'user@example.com',
    sendEmail: async () => { sends++; return { sent: true }; },
    renderEmail: fakeRenderEmail,
    promoCode: 'RENEW20OFF', renewLinkBase: 'https://tuviai.net/app',
    isMarketingSuppressed: async () => true,
    buildUnsubscribeUrls: preferenceStubs.buildUnsubscribeUrls,
  });
  assert.deepEqual(result, { sent: 0, skipped: 1, failed: 0 });
  assert.equal(sends, 0);
});
