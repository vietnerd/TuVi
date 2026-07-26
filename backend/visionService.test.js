'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeImageData, validateResult, VECTOR_SIZE } = require('./visionService');

test('normalizeImageData preserves a data URL', () => {
  assert.equal(normalizeImageData('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

test('normalizeImageData wraps raw base64 as JPEG', () => {
  assert.equal(normalizeImageData('AAAA'), 'data:image/jpeg;base64,AAAA');
});

test('validateResult returns a compact normalized 12-value vector', () => {
  const result = validateResult('hand', {
    kind:'hand', quality:1.5, vector:[-1, 0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 2],
    features:{ palmVisible:true }, summary:'Tóm tắt',
  });
  assert.equal(result.vector.length, VECTOR_SIZE);
  assert.equal(result.vector[0], 0);
  assert.equal(result.vector[11], 1);
  assert.equal(result.quality, 1);
  assert.equal(result.features.palmVisible, true);
  assert.equal(Object.hasOwn(result, 'imageData'), false);
});

test('validateResult rejects wrong kind and vector length', () => {
  assert.throws(() => validateResult('face', { kind:'hand', vector:[1] }), /INVALID_VISION_RESPONSE/);
});

