'use strict';

const { randomUUID } = require('node:crypto');
const { writeGrants } = require('./grantService');

function purchaseError(code) {
  return Object.assign(new Error(code), { code });
}

async function createPendingPurchase(db, {
  uid,
  profileId,
  productId,
  gateway,
  currency,
  now = new Date(),
}) {
  const productSnap = await db.collection('products').doc(productId).get();
  if (!productSnap.exists) throw purchaseError('PRODUCT_NOT_FOUND');

  const product = productSnap.data();
  const { grants: grantsSnapshot } = product;
  if (!grantsSnapshot || grantsSnapshot.length === 0) {
    throw purchaseError('PRODUCT_HAS_NO_GRANTS');
  }

  const normalizedCurrency = String(currency || '').toLowerCase();
  const priceEntry = product.pricing && product.pricing[normalizedCurrency];
  if (!priceEntry || priceEntry.enabled !== true) {
    throw purchaseError('PRODUCT_NOT_PURCHASABLE');
  }

  const purchaseId  = randomUUID();
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const priceSnapshot = {
    amountMinor: priceEntry.amountMinor,
    currency:    normalizedCurrency,
  };

  await purchaseRef.set({
    purchaseId,
    gatewayEventId:        null,
    providerCheckoutId:    null,
    providerPaymentId:     null,
    providerTransactionId: null,
    uid,
    profileId,
    productId,
    gateway,
    status:        'pending',
    promoCodeHash: null,
    grantsSnapshot,
    priceSnapshot,
    createdAt: now,
    paidAt:    null,
  });

  return { purchaseId, priceSnapshot };
}

async function completePurchase(db, {
  purchaseId,
  providerEventId,
  gatewayEventId,
  providerPaymentId = null,
  providerTransactionId = null,
  now = new Date(),
}) {
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const eventRef    = db.collection('processed_webhook_events').doc(providerEventId);

  return db.runTransaction(async (tx) => {
    const [purchaseSnap, eventSnap] = await Promise.all([
      tx.get(purchaseRef),
      tx.get(eventRef),
    ]);

    if (!purchaseSnap.exists) throw purchaseError('PURCHASE_NOT_FOUND');

    if (eventSnap.exists) {
      return { idempotent: true, purchaseId: eventSnap.data().purchaseId };
    }

    const purchase = purchaseSnap.data();

    if (purchase.status === 'paid') {
      tx.set(eventRef, { processedAt: now, purchaseId });
      return { idempotent: true, purchaseId };
    }

    if (purchase.status !== 'pending') {
      throw purchaseError('PURCHASE_NOT_PENDING');
    }

    tx.update(purchaseRef, {
      status: 'paid',
      gatewayEventId,
      providerPaymentId,
      providerTransactionId,
      paidAt: now,
    });

    writeGrants(
      tx,
      db,
      purchase.uid,
      purchaseId,
      purchase.gateway,
      purchase.grantsSnapshot,
      { profileId: purchase.profileId, uid: purchase.uid },
      now,
    );

    tx.set(eventRef, { processedAt: now, purchaseId });

    return { idempotent: false, purchaseId };
  });
}

module.exports = { createPendingPurchase, completePurchase };
