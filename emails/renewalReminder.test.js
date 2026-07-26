'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderRenewalReminderEmail } = require('./renewalReminder');

const LINK = 'https://tuviai.net/app?promo=RENEW20OFF';
const CODE = 'RENEW20OFF';
const EXPIRES = new Date('2026-08-01T00:00:00Z');
const UNSUBSCRIBE = 'https://tuviai.net/unsubscribe/?token=test';
const ONE_CLICK = 'https://tuviai.net/api/email/unsubscribe?token=test';
const render = (extra = {}) => renderRenewalReminderEmail({ renewLink: LINK, promoCode: CODE, expiresAt: EXPIRES, unsubscribeUrl: UNSUBSCRIBE, oneClickUnsubscribeUrl: ONE_CLICK, ...extra });

test('renderRenewalReminderEmail: subject mentions renewal and the discount', () => {
  const { subject } = render();
  assert.match(subject, /20%/);
});

test('renderRenewalReminderEmail: text and html both include the renew link and promo code', () => {
  const { text, html } = render();
  assert.ok(text.includes(LINK));
  assert.ok(text.includes(CODE));
  assert.ok(html.includes(LINK));
  assert.ok(html.includes(CODE));
  assert.ok(text.includes(UNSUBSCRIBE));
  assert.ok(html.includes(UNSUBSCRIBE));
});

test('renderRenewalReminderEmail: html sourced from external template, every token substituted', () => {
  const { html } = render();
  assert.match(html, /Gói của bạn sắp hết hạn/);
  assert.doesNotMatch(html, /\{\{RENEW_LINK\}\}/);
  assert.doesNotMatch(html, /\{\{PROMO_CODE\}\}/);
  assert.doesNotMatch(html, /\{\{EXPIRES_AT\}\}/);
  assert.doesNotMatch(html, /\{\{UNSUBSCRIBE_URL\}\}/);
});

test('renderRenewalReminderEmail: defaults to USD/UTC-formatted expiry date (primary US/Stripe market)', () => {
  const { html } = render();
  assert.match(html, /UTC/);
});

test('renderRenewalReminderEmail: currency:"vnd" explicitly opts back into Vietnam-locale formatting', () => {
  const { html } = render({ currency: 'vnd' });
  assert.doesNotMatch(html, /UTC/);
});

test('renderRenewalReminderEmail: includes one-click unsubscribe headers', () => {
  const { headers } = render();
  assert.equal(headers['List-Unsubscribe'], `<${ONE_CLICK}>`);
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});
