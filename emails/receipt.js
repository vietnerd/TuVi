'use strict';

const fs = require('fs');
const path = require('path');

// Purchase-receipt email template. Pure function aside from the one-time
// synchronous template-file read below — backend/services/webhookHandlers.js
// calls renderReceiptEmail() with a completed purchase doc's fields and hands
// the result straight to backend/services/emailService.js.
//
// The HTML body lives in receipt.template.html, not inline here, so a Stripo
// export (see that file's header comment) can replace it wholesale without
// touching this file. Read once at module load — this is a static design
// asset, not per-request data, and email volume here is low.
const HTML_TEMPLATE = fs.readFileSync(path.join(__dirname, 'receipt.template.html'), 'utf8');

function fillTemplate(template, values) {
  return Object.entries(values).reduce(
    (html, [token, value]) => html.split(`{{${token}}}`).join(String(value)),
    template,
  );
}

function formatAmount(amountMinor, currency) {
  const normalized = String(currency || '').toLowerCase();
  if (normalized === 'vnd') {
    // VND has no minor unit — amountMinor is already the whole VND amount
    // (see priceSnapshot construction in purchaseService.js).
    return `${amountMinor.toLocaleString('vi-VN')} ₫`;
  }
  // Every other currency in this app follows Stripe's minor-unit convention
  // (e.g. USD cents).
  const major = amountMinor / 100;
  return `${major.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${normalized.toUpperCase()}`;
}

// USD is now the primary sales currency (US/diaspora market), so a USD
// transaction shows an English/UTC-formatted date instead of assuming the
// customer is on Vietnam time. VND (or no currency given) keeps the original
// Vietnam-locale formatting unchanged — no behavior change for VND buyers.
// There's no per-customer timezone on file yet, so UTC is the neutral choice
// for USD rather than guessing one US region; revisit once the English
// version captures a real locale/timezone per user.
function formatDate(date, currency) {
  if (String(currency || '').toLowerCase() === 'usd') {
    return new Date(date).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC';
  }
  return new Date(date).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

function renderReceiptEmail({ productName, amountMinor, currency, purchaseId, paidAt }) {
  const amount = formatAmount(amountMinor, currency);
  const when   = formatDate(paidAt || new Date(), currency);

  const subject = `Xác nhận thanh toán — ${productName}`;

  const text = [
    `Cảm ơn bạn đã sử dụng Tử Vi AI!`,
    ``,
    `Sản phẩm: ${productName}`,
    `Số tiền: ${amount}`,
    `Thời gian: ${when}`,
    `Mã giao dịch: ${purchaseId}`,
    ``,
    `Nếu bạn không thực hiện giao dịch này hoặc cần hỗ trợ, vui lòng trả lời email này.`,
    ``,
    `Điều khoản: https://tuviai.net/terms/`,
    `Chính sách bảo mật: https://tuviai.net/privacy/`,
    `Hỗ trợ: support@tuviai.net`,
  ].join('\n');

  const html = fillTemplate(HTML_TEMPLATE, {
    PRODUCT_NAME: productName,
    AMOUNT:       amount,
    PAID_AT:      when,
    PURCHASE_ID:  purchaseId,
  });

  return { subject, html, text };
}

module.exports = { renderReceiptEmail, formatAmount, formatDate, fillTemplate };
