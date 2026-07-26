'use strict';

const { completePurchase: defaultCompletePurchase } = require('./purchaseService');

const FLOW_VERSION = 'entitlements_v1';

function webhookError(code) {
  return Object.assign(new Error(code), { code });
}

async function handleStripeEvent(db, event, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;

  if (!event || event.type !== 'checkout.session.completed') {
    return { handled: false };
  }

  const session = event.data && event.data.object;
  const meta    = (session && session.metadata) || {};
  if (meta.flowVersion !== FLOW_VERSION) {
    return { handled: false };
  }
  if (!meta.purchaseId) throw webhookError('MISSING_PURCHASE_ID');

  await completePurchase(db, {
    purchaseId:            meta.purchaseId,
    providerEventId:       event.id,
    gatewayEventId:        event.id,
    providerPaymentId:     session.payment_intent ?? null,
    providerTransactionId: session.id,
  });

  return { handled: true };
}

async function handleZaloPayCallback(db, dataJson, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;
  const embedData = JSON.parse((dataJson && dataJson.embed_data) || '{}');

  if (embedData.flowVersion !== FLOW_VERSION) {
    return { handled: false };
  }
  if (!embedData.purchaseId) throw webhookError('MISSING_PURCHASE_ID');

  await completePurchase(db, {
    purchaseId:            embedData.purchaseId,
    providerEventId:       dataJson.app_trans_id,
    gatewayEventId:        dataJson.app_trans_id,
    providerPaymentId:     null,
    providerTransactionId: dataJson.zp_trans_id ?? dataJson.app_trans_id,
  });

  return { handled: true };
}

function extractCodeFromContent(content) {
  const match = String(content || '').match(/DH[0-9A-F]{12}/);
  return match ? match[0] : null;
}

async function handleSePayCallback(db, payload, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;
  const code = (payload && payload.code) || extractCodeFromContent(payload && payload.content);
  if (!code) return { handled: false };

  const refSnap = await db.collection('purchases_by_bank_ref').doc(code).get();
  if (!refSnap.exists) return { handled: false };

  const { purchaseId } = refSnap.data();
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const purchaseSnap = await purchaseRef.get();
  if (!purchaseSnap.exists) return { handled: false };

  const purchase = purchaseSnap.data();
  const transferAmount = Number(payload.transferAmount);
  if (!Number.isFinite(transferAmount) || transferAmount < purchase.priceSnapshot.amountMinor) {
    await purchaseRef.update({
      underpaidAt: new Date(),
      underpaidAmount: Number.isFinite(transferAmount) ? transferAmount : null,
    });
    return { handled: true, underpaid: true };
  }

  await completePurchase(db, {
    purchaseId,
    providerEventId:       payload.id ?? payload.referenceCode,
    gatewayEventId:        payload.id ?? payload.referenceCode,
    providerPaymentId:     null,
    providerTransactionId: payload.referenceCode ?? payload.id,
  });

  return { handled: true };
}

module.exports = {
  handleStripeEvent,
  handleZaloPayCallback,
  handleSePayCallback,
  extractCodeFromContent,
  FLOW_VERSION,
};
