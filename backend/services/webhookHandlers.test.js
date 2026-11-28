'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const {
  handleStripeEvent,
  handleStripeInvoicePaid,
  handleStripeSubscriptionUpdated,
  handleStripeSubscriptionDeleted,
  handleZaloPayCallback,
  handleSePayCallback,
  extractCodeFromContent,
  FLOW_VERSION,
} = require('./webhookHandlers');

function makeStripeEvent(overrides = {}) {
  return {
    id:   'evt_123',
    type: 'checkout.session.completed',
    data: {
      object: {
        id:             'cs_123',
        payment_intent: 'pi_123',
        metadata:       { purchaseId: 'pur_123', flowVersion: FLOW_VERSION },
      },
    },
    ...overrides,
  };
}

function makeZaloPayData(overrides = {}) {
  return {
    app_trans_id: '20260702_123',
    zp_trans_id:  'zp_123',
    amount:       99000,
    embed_data:   JSON.stringify({ purchaseId: 'pur_123', flowVersion: FLOW_VERSION }),
    ...overrides,
  };
}

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
    };
  }

  function makeDocRef(path) {
    return {
      collection: (sub) => makeColRef(`${path}/${sub}`),
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
      set: async (data, opts) => {
        const base = (opts && opts.merge) ? (store.get(path) || {}) : {};
        store.set(path, { ...base, ...data });
      },
      update: async (data) => {
        store.set(path, { ...(store.get(path) || {}), ...data });
      },
    };
  }

  return {
    collection: (col) => makeColRef(col),
    _get:   (key) => store.get(key),
    _store: store,
  };
}

function seedBankPurchase(db, {
  code = 'DHA1B2C3D4E5F6',
  purchaseId = 'pur_bank_1',
  amountMinor = 99000,
  payerEmail = null,
} = {}) {
  db._store.set(`purchases_by_bank_ref/${code}`, { purchaseId });
  db._store.set(`purchases/${purchaseId}`, {
    purchaseId,
    uid:           'uid_1',
    profileId:     'profile_1',
    productId:     'tuvi.questions.full',
    productName:   'Gói Luận Giải Tử Vi Toàn Diện',
    gateway:       'bank_qr',
    status:        'pending',
    priceSnapshot: { amountMinor, currency: 'vnd' },
    payerEmail,
  });
}

function seedPaidCheckoutPurchase(db, {
  purchaseId = 'pur_123',
  gateway = 'stripe',
  currency = 'usd',
  amountMinor = 499,
} = {}) {
  db._store.set(`purchases/${purchaseId}`, {
    purchaseId,
    uid: 'uid_1',
    productId: 'tuvi.monthly',
    productName: 'Tu Vi AI Monthly',
    gateway,
    status: 'paid',
    priceSnapshot: { amountMinor, currency },
    payerEmail: 'payer@example.com',
    paidAt: new Date('2026-07-13T12:00:00Z'),
  });
}

test('handleStripeEvent: non-checkout event returns handled:false and does not call completePurchase', async () => {
  let called = false;
  const result = await handleStripeEvent(null, makeStripeEvent({ type: 'customer.created' }), {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleStripeEvent: missing flowVersion returns handled:false for legacy fallback', async () => {
  let called = false;
  const event = makeStripeEvent({
    data: { object: { id: 'cs_legacy', payment_intent: 'pi_legacy', metadata: {} } },
  });

  const result = await handleStripeEvent(null, event, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleStripeEvent: mismatched flowVersion returns handled:false', async () => {
  let called = false;
  const event = makeStripeEvent({
    data: { object: { id: 'cs_old', payment_intent: 'pi_old', metadata: { flowVersion: 'other', purchaseId: 'pur_1' } } },
  });

  const result = await handleStripeEvent(null, event, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleStripeEvent: missing purchaseId throws MISSING_PURCHASE_ID', async () => {
  const event = makeStripeEvent({
    data: { object: { id: 'cs_1', payment_intent: 'pi_1', metadata: { flowVersion: FLOW_VERSION } } },
  });

  await assert.rejects(
    () => handleStripeEvent(null, event, { completePurchase: async () => {} }),
    { code: 'MISSING_PURCHASE_ID' },
  );
});

test('handleStripeEvent: happy path calls completePurchase with exact args', async () => {
  let captured;
  const db = {};
  const result = await handleStripeEvent(db, makeStripeEvent(), {
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.gotDb, db);
  assert.deepEqual(captured.args, {
    purchaseId:            'pur_123',
    providerEventId:       'evt_123',
    gatewayEventId:        'evt_123',
    providerPaymentId:     'pi_123',
    providerTransactionId: 'cs_123',
  });
});

test('handleStripeEvent: null payment_intent maps to providerPaymentId null', async () => {
  let captured;
  const event = makeStripeEvent({
    data: { object: { id: 'cs_123', payment_intent: undefined, metadata: { purchaseId: 'pur_123', flowVersion: FLOW_VERSION } } },
  });

  await handleStripeEvent(null, event, {
    completePurchase: async (_db, args) => { captured = args; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.equal(captured.providerPaymentId, null);
});

test('handleStripeEvent: verified payer receives receipt after first completion', async () => {
  const db = makeMemoryDb();
  seedPaidCheckoutPurchase(db);
  let sent;

  await handleStripeEvent(db, makeStripeEvent(), {
    completePurchase: async (_db, args) => ({ idempotent: false, purchaseId: args.purchaseId }),
    sendEmail: async (message) => { sent = message; return { sent: true }; },
  });

  assert.equal(sent.to, 'payer@example.com');
  assert.match(sent.subject, /Tu Vi AI Monthly/);
});

test('handleZaloPayCallback: missing flowVersion returns handled:false for legacy fallback', async () => {
  let called = false;
  const data = makeZaloPayData({ embed_data: JSON.stringify({ userId: 'legacy_uid' }) });

  const result = await handleZaloPayCallback(null, data, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleZaloPayCallback: mismatched flowVersion returns handled:false', async () => {
  let called = false;
  const data = makeZaloPayData({ embed_data: JSON.stringify({ purchaseId: 'pur_1', flowVersion: 'other' }) });

  const result = await handleZaloPayCallback(null, data, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleZaloPayCallback: missing purchaseId throws MISSING_PURCHASE_ID', async () => {
  const data = makeZaloPayData({ embed_data: JSON.stringify({ flowVersion: FLOW_VERSION }) });

  await assert.rejects(
    () => handleZaloPayCallback(null, data, { completePurchase: async () => {} }),
    { code: 'MISSING_PURCHASE_ID' },
  );
});

test('handleZaloPayCallback: happy path calls completePurchase with exact args', async () => {
  let captured;
  const db = {};
  const result = await handleZaloPayCallback(db, makeZaloPayData(), {
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.gotDb, db);
  assert.deepEqual(captured.args, {
    purchaseId:            'pur_123',
    providerEventId:       '20260702_123',
    gatewayEventId:        '20260702_123',
    providerPaymentId:     null,
    providerTransactionId: 'zp_123',
  });
});

test('handleZaloPayCallback: missing zp_trans_id falls back to app_trans_id', async () => {
  let captured;
  const data = makeZaloPayData({ zp_trans_id: undefined });

  await handleZaloPayCallback(null, data, {
    completePurchase: async (_db, args) => { captured = args; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.equal(captured.providerTransactionId, '20260702_123');
});

test('handleZaloPayCallback: verified payer receives receipt after first completion', async () => {
  const db = makeMemoryDb();
  seedPaidCheckoutPurchase(db, { gateway: 'zalopay', currency: 'vnd', amountMinor: 99000 });
  let sent;

  await handleZaloPayCallback(db, makeZaloPayData(), {
    completePurchase: async (_db, args) => ({ idempotent: false, purchaseId: args.purchaseId }),
    sendEmail: async (message) => { sent = message; return { sent: true }; },
  });

  assert.equal(sent.to, 'payer@example.com');
  assert.match(sent.subject, /Tu Vi AI Monthly/);
});

function makeInvoicePaidEvent(overrides = {}) {
  return {
    id:   'evt_inv_1',
    type: 'invoice.paid',
    data: {
      object: {
        id:             'in_123',
        billing_reason: 'subscription_cycle',
        amount_paid:    500,
        currency:       'usd',
        parent: {
          subscription_details: {
            metadata: {
              uid: 'uid_1', subscriptionKey: 'tuvi', productId: 'tuvi.monthly',
              periodDays: '30', quotaLimit: '4',
            },
          },
        },
      },
    },
    ...overrides,
  };
}

function makeSubscriptionDeletedEvent(overrides = {}) {
  return {
    id:   'evt_sub_del_1',
    type: 'customer.subscription.deleted',
    data: {
      object: {
        id: 'sub_123',
        metadata: { uid: 'uid_1', subscriptionKey: 'tuvi', productId: 'tuvi.monthly' },
      },
    },
    ...overrides,
  };
}

test('handleStripeInvoicePaid: billing_reason subscription_create (first invoice) is skipped, not renewed', async () => {
  let called = false;
  const event = makeInvoicePaidEvent({ data: { object: { ...makeInvoicePaidEvent().data.object, billing_reason: 'subscription_create' } } });

  const result = await handleStripeInvoicePaid(null, event, {
    completeStripeRenewal: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false, 'first-invoice must not double-renew period 1 (already handled by checkout.session.completed)');
});

test('handleStripeInvoicePaid: subscription_cycle renews with metadata read from invoice.parent.subscription_details', async () => {
  let captured;
  const db = {};
  const result = await handleStripeInvoicePaid(db, makeInvoicePaidEvent(), {
    completeStripeRenewal: async (gotDb, args) => { captured = { gotDb, args }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.gotDb, db);
  assert.deepEqual(captured.args, {
    invoiceId:       'in_123',
    uid:             'uid_1',
    subscriptionKey: 'tuvi',
    productId:       'tuvi.monthly',
    periodDays:      30,
    quotaLimit:      4,
    amountMinor:     500,
    currency:        'usd',
  });
});

test('handleStripeInvoicePaid: missing subscription metadata throws', async () => {
  const event = makeInvoicePaidEvent({
    data: { object: { ...makeInvoicePaidEvent().data.object, parent: { subscription_details: { metadata: {} } } } },
  });

  await assert.rejects(
    () => handleStripeInvoicePaid(null, event, { completeStripeRenewal: async () => {} }),
    { code: 'MISSING_SUBSCRIPTION_METADATA' },
  );
});

test('handleStripeInvoicePaid: legacy bundle metadata migrates answer quota to the 10-profile key', async () => {
  let captured;
  const db = {};
  const event = makeInvoicePaidEvent({
    data: { object: { ...makeInvoicePaidEvent().data.object, parent: { subscription_details: { metadata: {
      uid: 'uid_1', productId: 'tuviai.bundle.monthly', periodDays: '30',
      quotas: JSON.stringify({ tuvi_answers: 10, phongthuy: 4 }),
    } } } } },
  });

  const result = await handleStripeInvoicePaid(db, event, {
    completeStripeRenewal: async (gotDb, args) => { captured = { gotDb, args }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.deepEqual(captured.args, {
    invoiceId:   'in_123',
    uid:         'uid_1',
    productId:   'tuviai.bundle.monthly',
    periodDays:  30,
    amountMinor: 500,
    currency:    'usd',
    quotas:      { tuvi: 10, phongthuy: 4 },
  });
});

test('handleStripeInvoicePaid: neither subscriptionKey nor quotas present → throws', async () => {
  const event = makeInvoicePaidEvent({
    data: { object: { ...makeInvoicePaidEvent().data.object, parent: { subscription_details: { metadata: {
      uid: 'uid_1', productId: 'tuvi.monthly', periodDays: '30',
    } } } } },
  });

  await assert.rejects(
    () => handleStripeInvoicePaid(null, event, { completeStripeRenewal: async () => {} }),
    { code: 'MISSING_SUBSCRIPTION_METADATA' },
  );
});

test('handleStripeSubscriptionUpdated: syncs cancel_at_period_end across bundle keys while keeping active status', async () => {
  const db = makeMemoryDb();
  db._store.set('users/uid_1/subscriptions/tuvi', { status: 'active', periodNumber: 1, cancelAtPeriodEnd: false });
  db._store.set('users/uid_1/subscriptions/phongthuy', { status: 'active', periodNumber: 1, cancelAtPeriodEnd: false });

  const res = await handleStripeSubscriptionUpdated(db, {
    id: 'evt_sub_upd_1',
    type: 'customer.subscription.updated',
    data: {
      object: {
        id: 'sub_live_999',
        cancel_at_period_end: true,
        metadata: { uid: 'uid_1', quotas: JSON.stringify({ tuvi: 10, phongthuy: 4 }) },
      },
    },
  });

  assert.deepEqual(res, { handled: true, cancelAtPeriodEnd: true });
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').status, 'active');
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').cancelAtPeriodEnd, true);
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').stripeSubscriptionId, 'sub_live_999');
  assert.equal(db._get('users/uid_1/subscriptions/phongthuy').cancelAtPeriodEnd, true);
});

test('handleStripeSubscriptionDeleted: marks the subscription doc canceled', async () => {
  const db = makeMemoryDb();
  db._store.set('users/uid_1/subscriptions/tuvi', { status: 'active', periodNumber: 1 });

  const result = await handleStripeSubscriptionDeleted(db, makeSubscriptionDeletedEvent());

  assert.deepEqual(result, { handled: true });
  const sub = db._get('users/uid_1/subscriptions/tuvi');
  assert.equal(sub.status, 'canceled');
  assert.ok(sub.canceledAt instanceof Date);
  assert.equal(sub.periodNumber, 1, 'unrelated fields must be preserved');
});

test('handleStripeSubscriptionDeleted: missing metadata returns handled:false, no write', async () => {
  const db = makeMemoryDb();
  const event = makeSubscriptionDeletedEvent({ data: { object: { id: 'sub_no_meta', metadata: {} } } });

  const result = await handleStripeSubscriptionDeleted(db, event);

  assert.deepEqual(result, { handled: false });
  assert.equal(db._get('users/uid_1/subscriptions/tuvi'), undefined);
});

test('handleStripeSubscriptionDeleted: bundle metadata.quotas cancels every bundle subscription key', async () => {
  const db = makeMemoryDb();
  db._store.set('users/uid_1/subscriptions/tuvi', { status: 'active', periodNumber: 2 });
  db._store.set('users/uid_1/subscriptions/phongthuy', { status: 'active', periodNumber: 2 });
  const event = makeSubscriptionDeletedEvent({
    data: {
      object: {
        id: 'sub_bundle_1',
        metadata: {
          uid: 'uid_1',
          productId: 'tuviai.bundle.monthly',
          quotas: JSON.stringify({ tuvi: 10, phongthuy: 4 }),
        },
      },
    },
  });

  const result = await handleStripeSubscriptionDeleted(db, event);

  assert.deepEqual(result, { handled: true });
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').status, 'canceled');
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').periodNumber, 2);
  assert.equal(db._get('users/uid_1/subscriptions/phongthuy').status, 'canceled');
  assert.equal(db._get('users/uid_1/subscriptions/phongthuy').periodNumber, 2);
});

test('handleStripeSubscriptionDeleted: legacy tuvi_answers bundle also cancels migrated tuvi key without creating missing docs', async () => {
  const db = makeMemoryDb();
  db._store.set('users/uid_1/subscriptions/tuvi', { status: 'active', periodNumber: 3 });
  db._store.set('users/uid_1/subscriptions/phongthuy', { status: 'active', periodNumber: 3 });
  const event = makeSubscriptionDeletedEvent({
    data: {
      object: {
        id: 'sub_legacy_bundle',
        metadata: {
          uid: 'uid_1',
          productId: 'tuviai.bundle.monthly',
          quotas: JSON.stringify({ tuvi_answers: 10, phongthuy: 4 }),
        },
      },
    },
  });

  const result = await handleStripeSubscriptionDeleted(db, event);

  assert.deepEqual(result, { handled: true });
  assert.equal(db._get('users/uid_1/subscriptions/tuvi').status, 'canceled');
  assert.equal(db._get('users/uid_1/subscriptions/phongthuy').status, 'canceled');
  assert.equal(db._get('users/uid_1/subscriptions/tuvi_answers'), undefined, 'must not create ghost docs for absent keys');
});

test('extractCodeFromContent: extracts DH reference code from transfer content', () => {
  assert.equal(
    extractCodeFromContent('Bank transfer for DHA1B2C3D4E5F6 thank you'),
    'DHA1B2C3D4E5F6',
  );
});

test('handleSePayCallback: missing code returns handled:false', async () => {
  let called = false;
  const result = await handleSePayCallback(makeMemoryDb(), { content: 'no matching reference', transferAmount: 99000 }, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleSePayCallback: unknown code returns handled:false', async () => {
  let called = false;
  const result = await handleSePayCallback(makeMemoryDb(), {
    code: 'DHA1B2C3D4E5F6',
    transferAmount: 99000,
  }, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});

test('handleSePayCallback: code field happy path calls completePurchase with canonical purchase', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db);
  let captured;

  const result = await handleSePayCallback(db, {
    id:            'sepay_evt_1',
    referenceCode: 'bank_txn_1',
    code:          'DHA1B2C3D4E5F6',
    purchaseId:    'payload_must_not_win',
    transferAmount: 99000,
  }, {
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.gotDb, db);
  assert.deepEqual(captured.args, {
    purchaseId:            'pur_bank_1',
    providerEventId:       'sepay_evt_1',
    gatewayEventId:        'sepay_evt_1',
    providerPaymentId:     null,
    providerTransactionId: 'bank_txn_1',
  });
});

test('handleSePayCallback: content fallback path matches without code field', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db);
  let captured;

  const result = await handleSePayCallback(db, {
    id:            'sepay_evt_2',
    referenceCode: 'bank_txn_2',
    content:       'MBVCB DHA1B2C3D4E5F6 TUVI',
    transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => { captured = args; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.purchaseId, 'pur_bank_1');
  assert.equal(captured.providerEventId, 'sepay_evt_2');
});

test('handleSePayCallback: underpaid transfer marks purchase and does not complete', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { amountMinor: 99000 });
  let called = false;

  const result = await handleSePayCallback(db, {
    id:            'sepay_evt_under',
    referenceCode: 'bank_txn_under',
    code:          'DHA1B2C3D4E5F6',
    transferAmount: 50000,
  }, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: true, underpaid: true });
  assert.equal(called, false);
  const purchase = db._get('purchases/pur_bank_1');
  assert.equal(purchase.underpaidAmount, 50000);
  assert.ok(purchase.underpaidAt instanceof Date);
});

test('handleSePayCallback: invalid transferAmount does not complete purchase', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { amountMinor: 99000 });
  let called = false;

  const result = await handleSePayCallback(db, {
    id:            'sepay_evt_invalid_amount',
    referenceCode: 'bank_txn_invalid_amount',
    code:          'DHA1B2C3D4E5F6',
    transferAmount: 'not-a-number',
  }, {
    completePurchase: async () => { called = true; },
  });

  assert.deepEqual(result, { handled: true, underpaid: true });
  assert.equal(called, false);
  assert.equal(db._get('purchases/pur_bank_1').underpaidAmount, null);
});

test('handleSePayCallback: overpaid transfer completes purchase', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { amountMinor: 99000 });
  let captured;

  const result = await handleSePayCallback(db, {
    id:            'sepay_evt_over',
    referenceCode: 'bank_txn_over',
    code:          'DHA1B2C3D4E5F6',
    transferAmount: 100000,
  }, {
    completePurchase: async (_db, args) => { captured = args; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.purchaseId, 'pur_bank_1');
  assert.equal(captured.providerEventId, 'sepay_evt_over');
});

test('handleSePayCallback: purchase with payerEmail sends a receipt after completion', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { payerEmail: 'payer@example.com' });
  let sentTo, sentSubject;

  const result = await handleSePayCallback(db, {
    id: 'sepay_evt_receipt', referenceCode: 'bank_txn_receipt', code: 'DHA1B2C3D4E5F6', transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => ({ idempotent: false, purchaseId: args.purchaseId }),
    sendEmail: async ({ to, subject }) => { sentTo = to; sentSubject = subject; return { sent: true }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(sentTo, 'payer@example.com');
  assert.match(sentSubject, /Gói Luận Giải Tử Vi Toàn Diện/);
});

test('handleSePayCallback: legacy purchase without payerEmail sends no receipt', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db); // Historical purchases created before the identity gate may have no email.
  let called = false;

  await handleSePayCallback(db, {
    id: 'sepay_evt_noemail', referenceCode: 'bank_txn_noemail', code: 'DHA1B2C3D4E5F6', transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => ({ idempotent: false, purchaseId: args.purchaseId }),
    sendEmail: async () => { called = true; return { sent: true }; },
  });

  assert.equal(called, false);
});

test('handleSePayCallback: idempotent completion (already-processed webhook retry) sends no duplicate receipt', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { payerEmail: 'payer@example.com' });
  let called = false;

  await handleSePayCallback(db, {
    id: 'sepay_evt_retry', referenceCode: 'bank_txn_retry', code: 'DHA1B2C3D4E5F6', transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => ({ idempotent: true, purchaseId: args.purchaseId }),
    sendEmail: async () => { called = true; return { sent: true }; },
  });

  assert.equal(called, false);
});

test('handleSePayCallback: sendEmail throwing does not fail the webhook handler', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db, { payerEmail: 'payer@example.com' });

  const result = await handleSePayCallback(db, {
    id: 'sepay_evt_throw', referenceCode: 'bank_txn_throw', code: 'DHA1B2C3D4E5F6', transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => ({ idempotent: false, purchaseId: args.purchaseId }),
    sendEmail: async () => { throw new Error('SendGrid down'); },
  });

  assert.deepEqual(result, { handled: true });
});

test('handleSePayCallback: numeric payload.id is coerced to string for Firestore doc ID safety', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db);
  let captured;

  const result = await handleSePayCallback(db, {
    id: 92704,
    referenceCode: 881234,
    transferType: 'in',
    code: 'DHA1B2C3D4E5F6',
    transferAmount: 99000,
  }, {
    completePurchase: async (_db, args) => { captured = args; return { idempotent: false, purchaseId: args.purchaseId }; },
  });

  assert.deepEqual(result, { handled: true });
  assert.strictEqual(captured.providerEventId, '92704');
  assert.strictEqual(captured.gatewayEventId, '92704');
  assert.strictEqual(captured.providerTransactionId, '881234');
});

test('handleSePayCallback: outgoing transferType "out" is ignored and does not complete purchase', async () => {
  const db = makeMemoryDb();
  seedBankPurchase(db);
  let called = false;

  const result = await handleSePayCallback(db, {
    id: 92705,
    referenceCode: 'OUT_1',
    transferType: 'out',
    code: 'DHA1B2C3D4E5F6',
    transferAmount: 99000,
  }, {
    completePurchase: async () => { called = true; return { idempotent: false, purchaseId: 'pur_bank_1' }; },
  });

  assert.deepEqual(result, { handled: false });
  assert.equal(called, false);
});
