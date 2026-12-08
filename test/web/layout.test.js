import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, NODE_SIZE } from '../../web/src/flow/layout.js';

const stage = (id) => ({ id, type: 'stage', position: { x: 0, y: 0 } });

test('layout places nodes left to right and returns a route for each edge', async () => {
  const { nodes, routes } = await layout(
    [stage('a'), stage('b')],
    [{ id: 'a->b:next', source: 'a', target: 'b' }],
  );
  const a = nodes.find((n) => n.id === 'a');
  const b = nodes.find((n) => n.id === 'b');
  assert.ok(a.position.x < b.position.x);
  const pts = routes.get('a->b:next');
  assert.ok(pts.length >= 2);
  assert.ok(pts[0].x >= a.position.x && pts[0].x <= a.position.x + NODE_SIZE.stage.width + 1);
  assert.ok(pts.at(-1).x >= b.position.x && pts.at(-1).x <= b.position.x + NODE_SIZE.stage.width + 1);
});

test('two edges leaving one gate do not share the same route', async () => {
  const { routes } = await layout(
    [
      { id: 'g', type: 'gate', position: { x: 0, y: 0 } },
      stage('y'),
      { id: 'n', type: 'end', position: { x: 0, y: 0 } },
    ],
    [
      { id: 'g->y:yes', source: 'g', target: 'y' },
      { id: 'g->n:no', source: 'g', target: 'n' },
    ],
  );
  const yes = routes.get('g->y:yes').map((p) => `${p.x},${p.y}`).join(' ');
  const no = routes.get('g->n:no').map((p) => `${p.x},${p.y}`).join(' ');
  assert.notEqual(yes, no);
  assert.ok(routes.get('g->y:yes').length >= 2);
  assert.ok(routes.get('g->n:no').length >= 2);
});
