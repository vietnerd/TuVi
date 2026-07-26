'use strict';

const {
  isMarketingSuppressed: defaultIsMarketingSuppressed,
  buildUnsubscribeUrls: defaultBuildUnsubscribeUrls,
} = require('./emailPreferences');

const BUNDLE_PRODUCT_ID = 'tuviai.bundle.monthly';

function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

/**
 * Pure decision function — no I/O. Given one subscription doc's data, decides
 * whether it should receive a renewal-reminder email right now.
 *
 * Rules:
 *   - Only bundle subscriptions (productId === 'tuviai.bundle.monthly') —
 *     the reminder campaign doesn't apply to the old single-key products.
 *   - status must be 'active' (a canceled subscription doesn't get chased).
 *   - currentPeriodEnd must fall within [now, now + daysAhead] — not yet
 *     expired, and close enough to be worth nudging.
 *   - Not already reminded for this exact periodNumber (renewalReminderSentForPeriod),
 *     so a reminder is sent at most once per period even if the check runs
 *     more than once inside the window (e.g. cron firing daily).
 *
 * @param {object} data      - subscription doc data
 * @param {object} opts
 * @param {number} opts.daysAhead
 * @param {Date}   opts.now
 * @returns {boolean}
 */
function isDueForRenewalReminder(data, { daysAhead, now }) {
  if (!data) return false;
  if (data.productId !== BUNDLE_PRODUCT_ID) return false;
  if (data.status !== 'active') return false;

  const endMs = toMs(data.currentPeriodEnd);
  if (endMs === null) return false;

  const nowMs    = now.getTime();
  const windowMs = nowMs + daysAhead * 24 * 60 * 60 * 1000;
  if (endMs < nowMs || endMs > windowMs) return false;

  if (data.renewalReminderSentForPeriod === data.periodNumber) return false;

  return true;
}

/**
 * Finds every (uid, subscriptionKey) subscription doc across all users that
 * is due for a renewal reminder right now. Uses a Firestore collectionGroup
 * query (all 'subscriptions' subcollections regardless of parent uid) — real
 * Firestore requires a composite index for productId + currentPeriodEnd
 * range filters together (see firestore.indexes.json); the status/period
 * filtering happens in code via isDueForRenewalReminder so the query itself
 * stays a single simple range filter.
 *
 * @param {object} db
 * @param {object} opts
 * @param {number} opts.daysAhead
 * @param {Date}   opts.now
 * @returns {Promise<Array<{ uid, subscriptionKey, data }>>}
 */
async function findDueRenewalReminders(db, { daysAhead, now = new Date() }) {
  const windowEnd = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  const snapshot = await db.collectionGroup('subscriptions')
    .where('productId', '==', BUNDLE_PRODUCT_ID)
    .where('currentPeriodEnd', '<=', windowEnd)
    .get();

  const candidates = [];
  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (!isDueForRenewalReminder(data, { daysAhead, now })) continue;
    // Path shape: users/{uid}/subscriptions/{subscriptionKey}
    const segments = doc.ref.path.split('/');
    candidates.push({ uid: segments[1], subscriptionKey: segments[3], data });
  }
  return candidates;
}

/**
 * Sends the renewal-reminder email for every due subscription and marks
 * renewalReminderSentForPeriod so the same period is never emailed twice.
 * Failures for one candidate (bad email, SendGrid error) don't stop the rest.
 *
 * @param {object}   db
 * @param {object}   opts
 * @param {number}   [opts.daysAhead=5]
 * @param {Date}     [opts.now]
 * @param {Function} [opts.findCandidates] - override for testing; defaults to findDueRenewalReminders
 * @param {Function} opts.getPayerEmail    - async (uid) => string|null — looks up the account's email
 * @param {Function} opts.sendEmail        - async ({to, subject, html, text}) => void
 * @param {string}   opts.promoCode        - e.g. 'RENEW20OFF'
 * @param {string}   opts.renewLinkBase    - e.g. 'https://tuviai.net/app'
 * @returns {Promise<{ sent: number, skipped: number, failed: number }>}
 */
async function sendRenewalReminders(db, {
  daysAhead = 5,
  now = new Date(),
  findCandidates = findDueRenewalReminders,
  getPayerEmail,
  sendEmail,
  renderEmail,
  promoCode,
  renewLinkBase,
  isMarketingSuppressed = defaultIsMarketingSuppressed,
  buildUnsubscribeUrls = defaultBuildUnsubscribeUrls,
}) {
  const candidates = await findCandidates(db, { daysAhead, now });
  let sent = 0, skipped = 0, failed = 0;

  // A bundle is stored as one subscriptions document per quota key. Group the
  // documents for the same user/product/period so one bundle produces one
  // reminder, then mark every member document after the send succeeds.
  const groups = new Map();
  for (const candidate of candidates) {
    const endMs = toMs(candidate.data.currentPeriodEnd);
    const key = [candidate.uid, candidate.data.productId, candidate.data.periodNumber, endMs].join(':');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candidate);
  }

  for (const group of groups.values()) {
    const { uid, data } = group[0];
    try {
      const email = await getPayerEmail(uid);
      if (!email) { skipped++; continue; }
      if (await isMarketingSuppressed(db, email)) { skipped++; continue; }

      const unsubscribe = buildUnsubscribeUrls(email);

      const message = renderEmail({
        renewLink: `${renewLinkBase}?promo=${encodeURIComponent(promoCode)}`,
        promoCode,
        expiresAt: data.currentPeriodEnd,
        unsubscribeUrl: unsubscribe.pageUrl,
        oneClickUnsubscribeUrl: unsubscribe.oneClickUrl,
      });
      const result = await sendEmail({ to: email, ...message });
      if (!result?.sent) throw new Error(result?.reason || 'EMAIL_SEND_FAILED');

      await Promise.all(group.map(({ subscriptionKey }) => (
        db.collection('users').doc(uid).collection('subscriptions').doc(subscriptionKey)
          .update({ renewalReminderSentForPeriod: data.periodNumber })
      )));
      sent++;
    } catch (err) {
      failed++;
    }
  }

  return { sent, skipped, failed };
}

module.exports = {
  BUNDLE_PRODUCT_ID,
  isDueForRenewalReminder,
  findDueRenewalReminders,
  sendRenewalReminders,
};
