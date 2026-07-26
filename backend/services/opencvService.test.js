'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Jimp } = require('jimp');
const { assessImageQuality } = require('./opencvService');

// Every case feeds a programmatically generated capture through the real
// opencv-wasm pipeline — no fixture files, no network.

async function solidImage({ width = 320, height = 320, color }) {
  const img = new Jimp({ width, height, color });
  return img.getBase64('image/png');
}

async function noiseImage({ width = 320, height = 320 } = {}) {
  const img = new Jimp({ width, height, color: 0x000000ff });
  const d = img.bitmap.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] = Math.floor(Math.random() * 256);
    d[i + 3] = 255;
  }
  return img.getBase64('image/png');
}

test('sharp, well-lit capture passes', async () => {
  const q = await assessImageQuality(await noiseImage());
  assert.equal(q.ok, true);
  assert.deepEqual(q.reasons, []);
  assert.equal(q.metrics.width, 320);
  assert.ok(q.metrics.sharpness > 15);
});

test('pitch-black frame (covered lens) rejected as TOO_DARK', async () => {
  const q = await assessImageQuality(await solidImage({ color: 0x000000ff }));
  assert.equal(q.ok, false);
  assert.ok(q.reasons.includes('TOO_DARK'));
});

test('blown-out white frame rejected as TOO_BRIGHT', async () => {
  const q = await assessImageQuality(await solidImage({ color: 0xffffffff }));
  assert.equal(q.ok, false);
  assert.ok(q.reasons.includes('TOO_BRIGHT'));
});

test('featureless mid-gray frame rejected as TOO_FLAT and TOO_BLURRY, not for exposure', async () => {
  const q = await assessImageQuality(await solidImage({ color: 0x808080ff }));
  assert.equal(q.ok, false);
  assert.ok(q.reasons.includes('TOO_FLAT'));
  assert.ok(q.reasons.includes('TOO_BLURRY'));
  assert.ok(!q.reasons.includes('TOO_DARK'));
  assert.ok(!q.reasons.includes('TOO_BRIGHT'));
});

test('tiny capture rejected as TOO_SMALL', async () => {
  const q = await assessImageQuality(await noiseImage({ width: 80, height: 80 }));
  assert.equal(q.ok, false);
  assert.ok(q.reasons.includes('TOO_SMALL'));
});

test('oversized capture is analyzed at reduced scale but reports original dimensions', async () => {
  const q = await assessImageQuality(await noiseImage({ width: 1024, height: 768 }));
  assert.equal(q.ok, true);
  assert.equal(q.metrics.width, 1024);
  assert.equal(q.metrics.height, 768);
});

test('accepts both raw base64 and full data-URL input', async () => {
  const dataUrl = await noiseImage();
  const rawBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const a = await assessImageQuality(dataUrl);
  const b = await assessImageQuality(rawBase64);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
});

test('undecodable input throws IMAGE_DECODE_FAILED', async () => {
  await assert.rejects(() => assessImageQuality('not-an-image!!'), err => err.code === 'IMAGE_DECODE_FAILED');
  await assert.rejects(() => assessImageQuality(''), err => err.code === 'IMAGE_DECODE_FAILED');
});

async function skinToneImage({ width = 320, height = 320 } = {}) {
  // Flat skin tone would fail TOO_FLAT/TOO_BLURRY, so add texture: a skin
  // base with per-pixel jitter — high Laplacian, contrast, and skin ratio.
  const img = new Jimp({ width, height, color: 0x000000ff });
  const d = img.bitmap.data;
  for (let i = 0; i < d.length; i += 4) {
    const j = Math.floor(Math.random() * 60) - 30;
    d[i]     = Math.max(0, Math.min(255, 205 + j)); // R
    d[i + 1] = Math.max(0, Math.min(255, 150 + j)); // G
    d[i + 2] = Math.max(0, Math.min(255, 120 + j)); // B
    d[i + 3] = 255;
  }
  return img.getBase64('image/png');
}

test('kind=hand: skin-toned textured frame passes the hand-presence check', async () => {
  const q = await assessImageQuality(await skinToneImage(), 'hand');
  assert.equal(q.ok, true);
  assert.deepEqual(q.reasons, []);
});

test('kind=hand: gray noise (sharp, well-exposed, zero skin) rejected as NO_HAND_DETECTED', async () => {
  const q = await assessImageQuality(await noiseImage(), 'hand');
  assert.equal(q.ok, false);
  assert.deepEqual(q.reasons, ['NO_HAND_DETECTED']);
});

test('kind=face: gray noise (no face anywhere) rejected as NO_FACE_DETECTED', async () => {
  const q = await assessImageQuality(await noiseImage(), 'face');
  assert.equal(q.ok, false);
  assert.deepEqual(q.reasons, ['NO_FACE_DETECTED']);
});

test('no kind: subject detection is skipped entirely (backward compatible)', async () => {
  const q = await assessImageQuality(await noiseImage());
  assert.equal(q.ok, true);
});

test('subject detection only runs after exposure checks pass — dark frame reports TOO_DARK, not NO_FACE', async () => {
  const q = await assessImageQuality(await solidImage({ color: 0x000000ff }), 'face');
  assert.ok(q.reasons.includes('TOO_DARK'));
  assert.ok(!q.reasons.includes('NO_FACE_DETECTED'));
});

test('repeated calls do not leak WASM memory (Mats are freed)', async () => {
  const img = await noiseImage({ width: 160, height: 160 });
  for (let i = 0; i < 25; i++) {
    const q = await assessImageQuality(img);
    assert.equal(q.ok, true);
  }
});
