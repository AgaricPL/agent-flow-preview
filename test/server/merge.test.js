import test from 'node:test';
import assert from 'node:assert/strict';
import { deepMerge } from '../../server/config/merge.js';

test('deepMerge merges maps, replaces arrays, keeps inputs', () => {
  const base = { a: { x: 1, y: [1, 2] }, b: 1 };
  const out = deepMerge(base, { a: { y: [3] }, c: 2 });
  assert.deepEqual(out, { a: { x: 1, y: [3] }, b: 1, c: 2 });
  assert.deepEqual(base.a.y, [1, 2]);
});
test('undefined in over is ignored; null replaces', () => {
  assert.deepEqual(deepMerge({ a: 1, b: 2 }, { a: undefined, b: null }), { a: 1, b: null });
});
test('inputs are not mutated and result does not alias nested objects', () => {
  const base = { a: { x: 1 } };
  const over = { b: { z: 1 } };
  const out = deepMerge(base, over);
  out.a.x = 9; out.b.z = 9;
  assert.equal(base.a.x, 1);
  assert.equal(over.b.z, 1);
});
test('null/undefined base is treated as {}', () => {
  assert.deepEqual(deepMerge(undefined, { a: 1 }), { a: 1 });
  assert.deepEqual(deepMerge(null, { a: 1 }), { a: 1 });
});
test('prototype-polluting keys are skipped', () => {
  const evil = JSON.parse('{"__proto__":{"tools":1},"constructor":{"x":1},"prototype":{"y":1},"ok":{"__proto__":{"z":1}}}');
  const out = deepMerge({}, evil);
  assert.equal(out.tools, undefined);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.hasOwn(out, 'constructor'), false);
  assert.equal(Object.hasOwn(out, 'prototype'), false);
  assert.equal(Object.getPrototypeOf(out.ok), Object.prototype);
  assert.equal(out.ok.z, undefined);
  const out2 = deepMerge(evil, {});
  assert.equal(out2.tools, undefined);
  assert.equal(Object.getPrototypeOf(out2), Object.prototype);
});
