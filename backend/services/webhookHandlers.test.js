'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const {
  handleStripeEvent,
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
} = {}) {
  db._store.set(`purchases_by_bank_ref/${code}`, { purchaseId });
  db._store.set(`purchases/${purchaseId}`, {
    purchaseId,
    uid:           'uid_1',
    profileId:     'profile_1',
    productId:     'tuvi.questions.full',
    gateway:       'bank_qr',
    status:        'pending',
    priceSnapshot: { amountMinor, currency: 'vnd' },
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
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; },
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
    completePurchase: async (_db, args) => { captured = args; },
  });

  assert.equal(captured.providerPaymentId, null);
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
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; },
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
    completePurchase: async (_db, args) => { captured = args; },
  });

  assert.equal(captured.providerTransactionId, '20260702_123');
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
    completePurchase: async (gotDb, args) => { captured = { gotDb, args }; },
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
    completePurchase: async (_db, args) => { captured = args; },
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
    completePurchase: async (_db, args) => { captured = args; },
  });

  assert.deepEqual(result, { handled: true });
  assert.equal(captured.purchaseId, 'pur_bank_1');
  assert.equal(captured.providerEventId, 'sepay_evt_over');
});
