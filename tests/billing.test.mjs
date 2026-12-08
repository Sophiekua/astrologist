import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifySignature } from '../api/stripe-webhook.js';
import { rowIsPro, isPro } from '../api/_pro.js';

const sign = (payload, secret, t) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;

test('webhook signature: valid, tampered, wrong secret and stale', () => {
  const body = '{"type":"checkout.session.completed"}', secret = 'whsec_test', now = 1_800_000_000;
  assert.equal(verifySignature(body, sign(body, secret, now), secret, now), true);
  assert.equal(verifySignature(body + ' ', sign(body, secret, now), secret, now), false);
  assert.equal(verifySignature(body, sign(body, 'other', now), secret, now), false);
  assert.equal(verifySignature(body, sign(body, secret, now - 600), secret, now), false);
  assert.equal(verifySignature(body, '', secret, now), false);
});

test('pro status from the membership row', () => {
  const future = new Date(Date.now() + 30 * 864e5).toISOString(), past = new Date(Date.now() - 3 * 864e5).toISOString();
  assert.equal(rowIsPro({ status: 'active', current_period_end: future }), true);
  assert.equal(rowIsPro({ status: 'trialing', current_period_end: null }), true);
  assert.equal(rowIsPro({ status: 'active', current_period_end: past }), false);
  assert.equal(rowIsPro({ status: 'canceled', current_period_end: future }), false);
  assert.equal(rowIsPro({ status: 'past_due', current_period_end: future }), false);
  assert.equal(rowIsPro(null), false);
});

test('PRO_EMAILS gives free Pro without a database call', async () => {
  process.env.PRO_EMAILS = 'Owner@Example.com, tester@example.com';
  assert.equal(await isPro({ id: 'u1', email: 'owner@example.com', token: 't' }), true);
  delete process.env.PRO_EMAILS;
  assert.equal(await isPro(null), false);
});
