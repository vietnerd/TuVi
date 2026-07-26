'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { makeRouter } = require('./emailPreferences');

function appWith(opts = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({ db: {}, opts }));
  return app;
}

test('unsubscribe rejects an invalid token', async () => {
  const res = await request(appWith({ verifyUnsubscribeToken: () => null }))
    .post('/api/email/unsubscribe?token=bad').send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'INVALID_UNSUBSCRIBE_TOKEN');
});

test('unsubscribe accepts a signed token and records marketing suppression', async () => {
  const calls = [];
  const res = await request(appWith({
    verifyUnsubscribeToken: () => ({ email: 'user@example.com' }),
    suppressMarketingEmail: async (_db, email, opts) => calls.push({ email, opts }),
  })).post('/api/email/unsubscribe?token=ok').send({});
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { unsubscribed: true });
  assert.equal(calls[0].email, 'user@example.com');
});
