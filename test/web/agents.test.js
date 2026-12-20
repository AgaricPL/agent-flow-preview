import test from 'node:test';
import assert from 'node:assert/strict';
import { toGraph, sumTotals } from '../../web/src/flow/toGraph.js';
import { agentSeconds, agentTimeline } from '../../web/src/flow/agents.js';
import { layout, shapeKey } from '../../web/src/flow/layout.js';
import { boardViewport } from '../../web/src/flow/viewport.js';
import { iterationsOf, runForIteration } from '../../web/src/flow/iterations.js';

const startedAt = '2026-12-20T08:00:00Z';
const endedAt = '2026-12-20T08:05:00Z';
const now = Date.parse(endedAt);
const agent = (id, fields = {}) => ({ id, step: 'impl', startedAt, status: 'running', ...fields });
const run = {
  status: 'running',
  currentStep: 'impl',
  flowSnapshot: {
    steps: {
      impl: { type: 'stage', next: 'verify' },
      verify: { type: 'stage', next: 'done' },
      done: { type: 'end' },
    },
  },
  steps: [{ id: 'impl', status: 'running', segments: [{ kind: 'agent', startedAt }] }],
  agents: [agent('be'), agent('fe'), agent('tests')],
};

const children = (graph, id) => graph.edges.filter(e => e.source === id).map(e => e.target);

test('concurrent agents fork and join at verification without tripling run duration', async () => {
  const graph = toGraph(run, { now });
  assert.deepEqual(children(graph, 'impl'), ['agent:be', 'agent:fe', 'agent:tests']);
  assert.equal(sumTotals(run.steps, now).total, 300);
  const delegates = graph.nodes.filter(n => n.type === 'agent');
  assert.equal(delegates.reduce((s, n) => s + n.data.duration, 0), 900);
  for (const n of delegates) assert.deepEqual(children(graph, n.id), ['verify']);
  const laid = await layout(graph.nodes, graph.edges);
  assert.equal(laid.routes.size, graph.edges.length);
  const positions = laid.nodes.filter(n => n.type === 'agent').map(n => n.position);
  assert.equal(new Set(positions.map(p => p.x)).size, 1);
  assert.equal(new Set(positions.map(p => p.y)).size, 3);
});

test('dependencies and nested tasks connect once and collapse without changing stages', () => {
  const dependent = {
    ...run,
    agents: [
      agent('be'), agent('fe'),
      agent('tests', { dependsOn: ['be', 'fe'], parentId: 'be', status: 'waiting' }),
      agent('review', { step: 'verify', dependsOn: ['tests'] }),
    ],
  };
  const graph = toGraph(dependent);
  assert.deepEqual(children(graph, 'impl'), ['agent:be', 'agent:fe']);
  for (const id of ['be', 'fe']) assert.deepEqual(children(graph, 'agent:' + id), ['agent:tests']);
  assert.deepEqual(children(graph, 'agent:tests'), ['verify']);
  assert.deepEqual(children(graph, 'verify'), ['agent:review']);
  assert.deepEqual(children(graph, 'agent:review'), ['done']);
  const folded = toGraph(dependent, { expandAgents: false });
  assert.equal(folded.nodes.length, 3);
  assert.equal(folded.nodes[0].data.agents, 3);
  assert.deepEqual(children(folded, 'impl'), ['verify']);
});

test('the whole implementation group fits on Live, in Plan, and after opening a drawer', async () => {
  for (const stage of ['impl', 'plan']) {
    const agents = [agent('be'), agent('fe'), agent('qa', { dependsOn: ['be', 'fe'], status: 'planned' })]
      .map(a => stage === 'plan' ? { ...a, status: 'planned', startedAt: undefined } : a);
    const graph = toGraph({
      ...run, agents, currentStep: stage,
      flowSnapshot: { steps: { plan: { type: 'stage', next: 'impl' }, ...run.flowSnapshot.steps } },
    });
    const { nodes } = await layout(graph.nodes, graph.edges);
    for (const [width, selected] of [[1280, null], [930, 'agent:fe'], [580, 'plan']]) {
      const height = 500;
      const { x, y, zoom } = boardViewport({ nodes, width, height, selected });
      for (const n of nodes.filter(n => n.id === 'impl' || n.type === 'agent')) {
        assert.ok(x + n.position.x * zoom > 0);
        assert.ok(x + (n.position.x + n.width) * zoom < width);
        assert.ok(y + n.position.y * zoom > 0);
        assert.ok(y + (n.position.y + n.height) * zoom < height);
      }
    }
    const manual = { x: 45, y: -3, zoom: 1.76 };
    assert.deepEqual(boardViewport({ nodes, width: 930, height: 600, manual }), manual);
  }
});

test('live status, timers and results do not invalidate diagram layout', () => {
  const before = toGraph(run, { now: now - 1 });
  const after = toGraph({ ...run, agents: run.agents.map(a => ({ ...a, status: 'completed', endedAt })) });
  assert.equal(shapeKey(before.nodes, before.edges), shapeKey(after.nodes, after.edges));
  assert.equal(after.nodes.find(n => n.id === 'agent:be').data.duration, 300);
  assert.equal(agentSeconds({ status: 'planned' }, now), null);
  assert.equal(agentSeconds({ startedAt: endedAt, endedAt: startedAt }), null);
});

test('iteration tabs retain shared agents and only the requested branch', () => {
  const source = { ...run, agents: [agent('shared'), agent('a', { iteration: 'A' }), agent('b', { iteration: 'B' })] };
  assert.deepEqual(runForIteration(source, 'B').agents.map(a => a.id), ['shared', 'b']);
  assert.equal(runForIteration(source, null).agents.length, 3);
});

test('completed passes show their own verified goal and pull request', () => {
  const source = {
    ...run, iteration: 'B', iterations: [{ name: 'A' }, { name: 'B' }],
    goal: { title: 'Current goal' },
    passes: [{ iteration: 'A', goal: { title: 'Previous goal' }, pr: { url: 'https://github.com/acme/demo/pull/42' } }],
  };
  assert.equal(runForIteration(source, 'A').goal.title, 'Previous goal');
  assert.equal(runForIteration(source, 'B').goal.title, 'Current goal');
  assert.deepEqual(iterationsOf(source).map(i => i.pr), ['https://github.com/acme/demo/pull/42', null]);
});

test('timeline shows overlaps, excludes planned work and handles simultaneous starts', () => {
  const work = [agent('be'), agent('fe', { startedAt: '2026-12-20T08:02:30Z' }), { id: 'later' }];
  const result = agentTimeline(work, now);
  assert.equal(result.elapsed, 300);
  assert.equal(result.total, 450);
  assert.deepEqual(result.rows.map(row => [row.offset, row.width]), [[0, 100], [50, 50]]);
  assert.equal(agentTimeline([], now), null);
  assert.equal(agentTimeline([agent('early')], Date.parse(startedAt)).rows[0].width, 0);
});
