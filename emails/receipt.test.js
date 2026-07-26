'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderReceiptEmail, formatAmount, formatDate, fillTemplate } = require('./receipt');

test('formatAmount: VND has no minor unit — displays amountMinor as-is with grouping + đ', () => {
  assert.equal(formatAmount(99000, 'vnd'), '99.000 ₫');
});

test('formatAmount: USD divides by 100 (minor-unit convention) and shows 2 decimals', () => {
  assert.equal(formatAmount(999, 'usd'), '9.99 USD');
});

test('formatAmount: currency comparison is case-insensitive', () => {
  assert.equal(formatAmount(50000, 'VND'), '50.000 ₫');
});

test('renderReceiptEmail: subject includes product name', () => {
  const { subject } = renderReceiptEmail({
    productName: 'Gói Luận Giải Tử Vi Toàn Diện',
    amountMinor: 99000,
    currency: 'vnd',
    purchaseId: 'pur_123',
    paidAt: new Date('2026-07-11T10:00:00Z'),
  });
  assert.match(subject, /Gói Luận Giải Tử Vi Toàn Diện/);
});

test('renderReceiptEmail: text and html both include amount and purchaseId', () => {
  const { text, html } = renderReceiptEmail({
    productName: 'Gói Luận Giải Tử Vi Toàn Diện',
    amountMinor: 99000,
    currency: 'vnd',
    purchaseId: 'pur_123',
    paidAt: new Date('2026-07-11T10:00:00Z'),
  });
  assert.match(text, /99\.000 ₫/);
  assert.match(text, /pur_123/);
  assert.match(html, /99\.000 ₫/);
  assert.match(html, /pur_123/);
});

test('renderReceiptEmail: missing paidAt falls back to current time, does not throw', () => {
  assert.doesNotThrow(() => renderReceiptEmail({
    productName: 'X', amountMinor: 1000, currency: 'vnd', purchaseId: 'pur_1',
  }));
});

test('formatDate: renders a non-empty Vietnam-locale string (default, no currency given)', () => {
  const s = formatDate(new Date('2026-07-11T10:00:00Z'));
  assert.equal(typeof s, 'string');
  assert.ok(s.length > 0);
});

test('formatDate: vnd currency explicitly still uses Vietnam locale/timezone', () => {
  const s = formatDate(new Date('2026-07-11T10:00:00Z'), 'vnd');
  assert.equal(s, formatDate(new Date('2026-07-11T10:00:00Z')));
});

test('formatDate: usd currency renders in English, UTC, not Vietnam time', () => {
  const s = formatDate(new Date('2026-07-11T10:00:00Z'), 'usd');
  assert.match(s, /UTC/);
  assert.notEqual(s, formatDate(new Date('2026-07-11T10:00:00Z'), 'vnd'));
});

test('formatDate: currency comparison is case-insensitive (USD)', () => {
  assert.equal(formatDate(new Date('2026-07-11T10:00:00Z'), 'USD'), formatDate(new Date('2026-07-11T10:00:00Z'), 'usd'));
});

test('renderReceiptEmail: usd purchase renders the paid-at date in English/UTC, not Vietnam time', () => {
  const { text } = renderReceiptEmail({
    productName: 'Bundle', amountMinor: 999, currency: 'usd', purchaseId: 'pur_usd',
    paidAt: new Date('2026-07-11T10:00:00Z'),
  });
  assert.match(text, /UTC/);
});

test('fillTemplate: replaces every occurrence of a token, not just the first', () => {
  const out = fillTemplate('{{X}} and {{X}} again', { X: 'ok' });
  assert.equal(out, 'ok and ok again');
});

test('fillTemplate: unmatched tokens in the source are left untouched', () => {
  const out = fillTemplate('{{KNOWN}} {{UNKNOWN}}', { KNOWN: 'filled' });
  assert.equal(out, 'filled {{UNKNOWN}}');
});

test('fillTemplate: values are stringified, not required to already be strings', () => {
  const out = fillTemplate('count={{N}}', { N: 42 });
  assert.equal(out, 'count=42');
});

test('renderReceiptEmail: html comes from receipt.template.html, not an inline string — a swapped-in Stripo export takes effect with no code change', () => {
  const { html } = renderReceiptEmail({
    productName: 'Test Product', amountMinor: 1000, currency: 'vnd', purchaseId: 'pur_swap',
  });
  // Proves the HTML body is genuinely sourced from the external template file
  // (a marker string unique to receipt.template.html), not duplicated inline.
  assert.match(html, /Cảm ơn bạn đã sử dụng Tử Vi AI!/);
  assert.doesNotMatch(html, /\{\{PRODUCT_NAME\}\}/, 'token must be substituted, not left literal');
});
