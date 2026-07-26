'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const { sendReceiptIfEligible } = require('./receiptEmailService');

function makeDb(purchase) {
  return {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: purchase !== undefined, data: () => purchase }),
      }),
    }),
  };
}

const BASE_PURCHASE = {
  payerEmail:  'payer@example.com',
  productName: 'AI Tử Vi - Phong Thủy Nhà - Phong Thủy Đất Đai',
  productId:   'tuviai.bundle.monthly',
  priceSnapshot: { amountMinor: 999, currency: 'usd' },
  paidAt: new Date('2026-07-16T00:00:00Z'),
};

test('sendReceiptIfEligible: sends to purchase.payerEmail when present', async () => {
  const db = makeDb(BASE_PURCHASE);
  let sent = null;
  await sendReceiptIfEligible(db, 'p1', { sendEmail: async (msg) => { sent = msg; } });

  assert.ok(sent);
  assert.equal(sent.to, 'payer@example.com');
  assert.ok(sent.subject);
  assert.ok(sent.html);
  assert.ok(sent.text);
});

test('sendReceiptIfEligible: no payerEmail on the purchase -> no email sent', async () => {
  const db = makeDb({ ...BASE_PURCHASE, payerEmail: null });
  let called = false;
  await sendReceiptIfEligible(db, 'p1', { sendEmail: async () => { called = true; } });
  assert.equal(called, false);
});

test('sendReceiptIfEligible: purchase doc does not exist -> no email sent, does not throw', async () => {
  const db = makeDb(undefined);
  let called = false;
  await sendReceiptIfEligible(db, 'missing', { sendEmail: async () => { called = true; } });
  assert.equal(called, false);
});

test('sendReceiptIfEligible: sendEmail throwing is swallowed, never propagates to the caller', async () => {
  const db = makeDb(BASE_PURCHASE);
  await assert.doesNotReject(() =>
    sendReceiptIfEligible(db, 'p1', { sendEmail: async () => { throw new Error('SendGrid down'); } })
  );
});

test('sendReceiptIfEligible: falls back to productId when productName is missing', async () => {
  const db = makeDb({ ...BASE_PURCHASE, productName: undefined });
  let sent = null;
  await sendReceiptIfEligible(db, 'p1', { sendEmail: async (msg) => { sent = msg; } });
  assert.ok(sent.subject.includes('tuviai.bundle.monthly') || sent.html.includes('tuviai.bundle.monthly'));
});
