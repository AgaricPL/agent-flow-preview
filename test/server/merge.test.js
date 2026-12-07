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
