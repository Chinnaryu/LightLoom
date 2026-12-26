import assert from 'node:assert/strict';
import test from 'node:test';
import { ParameterRange } from '../../src/controller/parameter-catalog.mjs';
import {
  assertLoopbackEndpoint,
  ERROR_CODES,
  validateAdjustmentsMap,
  validateParameterId,
  validateParameterList,
  validateSafeIdentifier,
  validateSafeLabel,
} from '../../src/validation/schemas.mjs';

test('assertLoopbackEndpoint allows only loopback addresses', () => {
  assert.equal(assertLoopbackEndpoint('127.0.0.1', 7682), 'ws://127.0.0.1:7682');
  assert.equal(assertLoopbackEndpoint('localhost', 7682), 'ws://localhost:7682');
  assert.equal(assertLoopbackEndpoint('::1', 7682), 'ws://[::1]:7682');

  for (const host of ['0.0.0.0', '192.168.1.10', '10.0.0.1', 'example.com', '127.0.0.1.evil.com']) {
    assert.throws(() => assertLoopbackEndpoint(host, 7682), (err) => err.code === ERROR_CODES.NON_LOOPBACK_BLOCKED);
  }

  assert.throws(() => assertLoopbackEndpoint('127.0.0.1', 0), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => assertLoopbackEndpoint('127.0.0.1', 70000), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
});

test('parameter ID and list validation rejects injection and invalid names', () => {
  assert.equal(validateParameterId('Exposure2012'), 'Exposure2012');
  assert.equal(validateParameterId('LocalShadows2012'), 'LocalShadows2012');
  assert.equal(validateParameterId('LensBlur.Active'), 'LensBlur.Active');

  for (const bad of ['', '123', '../etc', 'LensBlur..Active', '.LeadingDot', 'Exposure; rm -rf', 'Exposure 2012', 'a'.repeat(80)]) {
    assert.throws(() => validateParameterId(bad), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  }

  assert.deepEqual(validateParameterList(['Exposure2012', 'Exposure2012', 'Tint']), ['Exposure2012', 'Tint']);
  assert.throws(() => validateParameterList([]), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
});

test('validateAdjustmentsMap blocks prototype pollution and non-finite numbers', () => {
  const clean = validateAdjustmentsMap({ Exposure2012: 0.5, Contrast2012: -10 });
  assert.deepEqual(clean, { Exposure2012: 0.5, Contrast2012: -10 });

  assert.throws(() => validateAdjustmentsMap({ Exposure2012: Number.NaN }), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => validateAdjustmentsMap({ Exposure2012: Infinity }), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => validateAdjustmentsMap({ Exposure2012: '0.5' }), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => validateAdjustmentsMap(JSON.parse('{"__proto__": 1}')), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
});

test('safe identifier and label reject traversal and control characters', () => {
  assert.equal(validateSafeIdentifier('plan_1234abcd5678', 'planId'), 'plan_1234abcd5678');
  assert.throws(() => validateSafeIdentifier('../../etc/passwd', 'planId'), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => validateSafeLabel('Photo\u0000Name', 'photoLabel'), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
  assert.throws(() => validateSafeLabel('   ', 'photoLabel'), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);
});

test('ParameterRange rounds float32 noise and detects Kelvin unit mismatch', () => {
  const exp = ParameterRange.parse([-5, 5, 2, 0.1, 0.5]);
  assert.equal(exp.round(0.2500000149011612), 0.25);
  assert.equal(exp.round(-0.00000001), 0);
  assert.equal(exp.isWithinRange(2.5), true);
  assert.equal(exp.isWithinRange(8), false);

  const temp = ParameterRange.parse([0, 100, 1, 0.5, 5]);
  assert.equal(temp.isLikelyUnitMismatch(5500), true);
  assert.equal(temp.isLikelyUnitMismatch(105), false);
  assert.equal(temp.isWithinRange(105), false);
});
