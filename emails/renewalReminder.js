'use strict';

const fs = require('fs');
const path = require('path');
const { fillTemplate, formatDate } = require('./receipt');

// Renewal-reminder email — sent a few days before a bundle subscription's
// current period ends, offering the RENEW20OFF Stripe Promotion Code. Same
// design as emails/receipt.js: HTML body lives in a separate template file
// so a Stripo export can replace it wholesale.
const HTML_TEMPLATE = fs.readFileSync(path.join(__dirname, 'renewalReminder.template.html'), 'utf8');

// currency defaults to 'usd' — the bundle's primary sales channel (Stripe/US
// market) — so the expiry date reads in English/UTC by default rather than
// Vietnam time. Pass currency:'vnd' explicitly for a Bank QR subscriber.
function renderRenewalReminderEmail({ renewLink, promoCode, expiresAt, unsubscribeUrl, oneClickUnsubscribeUrl, currency = 'usd' }) {
  const expiresAtText = formatDate(expiresAt, currency);
  const subject = 'Gói của bạn sắp hết hạn — giảm 20% khi gia hạn hôm nay';

  const text = [
    `Gói AI Tử Vi · Phong Thủy của bạn sẽ hết hạn vào ${expiresAtText}.`,
    '',
    `Gia hạn hôm nay để được giảm 20% cho kỳ tiếp theo:`,
    renewLink,
    '',
    `Hoặc dùng mã sau tại trang thanh toán: ${promoCode}`,
    '',
    'Nếu bạn không muốn nhận email ưu đãi tương tự, hãy hủy đăng ký tại:',
    unsubscribeUrl,
    '',
    'Điều khoản: https://tuviai.net/terms/',
    'Chính sách bảo mật: https://tuviai.net/privacy/',
    'Hỗ trợ: support@tuviai.net',
  ].join('\n');

  const html = fillTemplate(HTML_TEMPLATE, {
    RENEW_LINK: renewLink,
    PROMO_CODE: promoCode,
    EXPIRES_AT: expiresAtText,
    UNSUBSCRIBE_URL: unsubscribeUrl,
  });

  const headers = oneClickUnsubscribeUrl ? {
    'List-Unsubscribe': `<${oneClickUnsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  } : undefined;

  return { subject, html, text, ...(headers ? { headers } : {}) };
}

module.exports = { renderRenewalReminderEmail };
