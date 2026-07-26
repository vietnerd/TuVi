'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendEmail, isConfigured } = require('./emailService');

let savedApiKey, savedFromEmail;

beforeEach(() => {
  savedApiKey   = process.env.SENDGRID_API_KEY;
  savedFromEmail = process.env.SENDGRID_FROM_EMAIL;
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SENDGRID_FROM_EMAIL;
});

afterEach(() => {
  if (savedApiKey === undefined) delete process.env.SENDGRID_API_KEY; else process.env.SENDGRID_API_KEY = savedApiKey;
  if (savedFromEmail === undefined) delete process.env.SENDGRID_FROM_EMAIL; else process.env.SENDGRID_FROM_EMAIL = savedFromEmail;
});

test('isConfigured: false when SENDGRID_API_KEY missing', () => {
  process.env.SENDGRID_FROM_EMAIL = 'a@b.com';
  assert.equal(isConfigured(), false);
});

test('isConfigured: false when SENDGRID_FROM_EMAIL missing', () => {
  process.env.SENDGRID_API_KEY = 'SG.fake';
  assert.equal(isConfigured(), false);
});

test('isConfigured: true when both set', () => {
  process.env.SENDGRID_API_KEY = 'SG.fake';
  process.env.SENDGRID_FROM_EMAIL = 'a@b.com';
  assert.equal(isConfigured(), true);
});

test('sendEmail: not configured -> { sent:false, reason:NOT_CONFIGURED }, no throw', async () => {
  const result = await sendEmail({ to: 'user@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' });
  assert.deepEqual(result, { sent: false, reason: 'NOT_CONFIGURED' });
});

test('sendEmail: configured but missing "to" -> { sent:false, reason:MISSING_TO }, no throw', async () => {
  process.env.SENDGRID_API_KEY = 'SG.fake';
  process.env.SENDGRID_FROM_EMAIL = 'a@b.com';
  const result = await sendEmail({ subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' });
  assert.deepEqual(result, { sent: false, reason: 'MISSING_TO' });
});
