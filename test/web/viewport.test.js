import test from 'node:test';
import assert from 'node:assert/strict';
import { initialViewport } from '../../web/src/flow/viewport.js';

const n = (id, x, y = 0, width = 200, height = 100) => ({ id, position: { x, y }, width, height });
const toScreen = (v, x) => x * v.zoom + v.x;

test('a flow that fits at a readable zoom is fitted and centered', () => {
  const nodes = [n('a', 0), n('b', 300), n('c', 600)];
  const v = initialViewport({ nodes, width: 1200, height: 600, minZoom: 0.7, maxZoom: 1 });
  assert.equal(v.zoom, 1);
  // Graph is 800 wide: centered in 1200.
  assert.equal(toScreen(v, 0), 200);
  assert.equal(toScreen(v, 800), 1000);
});

test('a wide flow is shown at minZoom with the focus node centered', () => {
  const nodes = Array.from({ length: 14 }, (_, i) => n(`s${i}`, i * 300));
  const v = initialViewport({ nodes, width: 1200, height: 600, minZoom: 0.7, focusId: 's7' });
  assert.equal(v.zoom, 0.7);
  const center = toScreen(v, 7 * 300 + 100);
  assert.ok(Math.abs(center - 600) < 1e-9, String(center));
});

test('centering on a node near the start does not leave empty space before the flow', () => {
  const nodes = Array.from({ length: 14 }, (_, i) => n(`s${i}`, i * 300));
  const v = initialViewport({ nodes, width: 1200, height: 600, minZoom: 0.7, padding: 0.1, focusId: 's0' });
  assert.equal(v.zoom, 0.7);
  assert.ok(toScreen(v, 0) > 0 && toScreen(v, 0) <= 1200 * 0.1 + 1e-9);
  const end = initialViewport({ nodes, width: 1200, height: 600, minZoom: 0.7, padding: 0.1, focusId: 's13' });
  assert.ok(toScreen(end, 13 * 300 + 200) < 1200 && toScreen(end, 13 * 300 + 200) >= 1200 * 0.9 - 1e-9);
});

test('a fixed readable zoom stays put and centers the focus node', () => {
  const nodes = Array.from({ length: 14 }, (_, i) => n(`s${i}`, i * 300));
  const v = initialViewport({ nodes, width: 1200, height: 600, minZoom: 1.25, maxZoom: 1.25, focusId: 's7' });
  assert.equal(v.zoom, 1.25);
  const center = toScreen(v, 7 * 300 + 100);
  assert.ok(Math.abs(center - 600) < 1e-6, String(center));
});

test('without a focus node the first node is used; empty input gives the identity', () => {
  const nodes = Array.from({ length: 14 }, (_, i) => n(`s${i}`, i * 300));
  const v = initialViewport({ nodes, width: 1200, height: 600, minZoom: 0.7, padding: 0.1, focusId: 'missing' });
  assert.ok(toScreen(v, 0) > 0);
  assert.deepEqual(initialViewport({ nodes: [], width: 100, height: 100 }), { x: 0, y: 0, zoom: 1 });
});
