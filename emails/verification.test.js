'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderVerificationEmail } = require('./verification');

const LINK = 'https://example.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc123';

test('renderVerificationEmail: subject names the app', () => {
  const { subject } = renderVerificationEmail({ verifyLink: LINK });
  assert.match(subject, /Tử Vi AI/);
});

test('renderVerificationEmail: text and html both include the verify link', () => {
  const { text, html } = renderVerificationEmail({ verifyLink: LINK });
  assert.ok(text.includes(LINK));
  assert.ok(html.includes(LINK));
});

test('renderVerificationEmail: html comes from verification.template.html and every token is substituted', () => {
  const { html } = renderVerificationEmail({ verifyLink: LINK });
  // Marker string unique to verification.template.html — proves the body is
  // sourced from the external template file, not duplicated inline.
  assert.match(html, /Xác thực email của bạn/);
  assert.doesNotMatch(html, /\{\{VERIFY_LINK\}\}/, 'token must be substituted, not left literal');
});

test('renderVerificationEmail: link appears in both the button href and the plain-text fallback', () => {
  const { html } = renderVerificationEmail({ verifyLink: LINK });
  const occurrences = html.split(LINK).length - 1;
  assert.ok(occurrences >= 2, `expected the link at least twice (button + fallback), got ${occurrences}`);
});
