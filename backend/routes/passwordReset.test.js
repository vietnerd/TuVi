'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { makeRouter } = require('./passwordReset');

const RAW_LINK = 'https://example.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=secret&lang=en';

function appWith({ generate, sendEmail } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    firebaseAuth: { generatePasswordResetLink: generate ?? (async () => RAW_LINK) },
    opts: { sendEmail: sendEmail ?? (async () => ({ sent: true })) },
  }));
  return app;
}

test('password reset sends branded SendGrid email with Vietnamese Firebase action link', async () => {
  const calls = [];
  const res = await request(appWith({ sendEmail: async (message) => { calls.push(message); return { sent: true }; } }))
    .post('/api/auth/send-password-reset').send({ email: 'User@Example.com' });
  assert.equal(res.status, 200);
  assert.equal(calls[0].to, 'user@example.com');
  assert.match(calls[0].html, /mode=resetPassword/);
  assert.match(calls[0].html, /lang=vi/);
  assert.doesNotMatch(calls[0].html, /lang=en/);
});

test('password reset does not reveal that an account is absent', async () => {
  const err = Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
  const res = await request(appWith({ generate: async () => { throw err; } }))
    .post('/api/auth/send-password-reset').send({ email: 'missing@example.com' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { sent: true });
});

test('password reset reports SendGrid failure without exposing the reset link', async () => {
  const res = await request(appWith({ sendEmail: async () => ({ sent: false, reason: 'SEND_FAILED' }) }))
    .post('/api/auth/send-password-reset').send({ email: 'user@example.com' });
  assert.equal(res.status, 502);
  assert.equal(res.body.error, 'EMAIL_SEND_FAILED');
  assert.ok(!res.text.includes('oobCode'));
});
