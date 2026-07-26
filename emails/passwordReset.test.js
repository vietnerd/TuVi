'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderPasswordResetEmail } = require('./passwordReset');

const LINK = 'https://example.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=abc';

test('password reset template includes action link, legal footer, and no unresolved token', () => {
  const { subject, html, text } = renderPasswordResetEmail({ resetLink: LINK });
  assert.match(subject, /mật khẩu/i);
  assert.ok(html.includes(LINK));
  assert.ok(text.includes(LINK));
  assert.match(html, /\/terms\//);
  assert.match(html, /\/privacy\//);
  assert.doesNotMatch(html, /\{\{RESET_LINK\}\}/);
});
