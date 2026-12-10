import test from 'node:test';
import assert from 'node:assert/strict';
import { iterationsOf, runForIteration } from '../../web/src/flow/iterations.js';
import { toGraph } from '../../web/src/flow/toGraph.js';

const T = (m) => `2026-12-07T10:${String(m).padStart(2, '0')}:00.000Z`;
const entry = (id, iteration, status, a, b, extra = {}) => ({
  id, status, startedAt: T(a), endedAt: b === undefined ? undefined : T(b),
  segments: [{ kind: 'agent', startedAt: T(a), ...(b === undefined ? {} : { endedAt: T(b) }) }],
  ...(iteration ? { iteration } : {}), ...extra,
});
const flowSnapshot = {
  start: 'plan',
  steps: {
    plan: { type: 'stage', title: 'Plan', next: 'impl' },
    impl: { type: 'stage', title: 'Implementation', next: 'verify' },
    verify: { type: 'stage', title: 'Tests', next: 'pr' },
    pr: { type: 'stage', title: 'Pull request', next: 'done' },
    done: { type: 'end', title: 'Done' },
  },
};
const run = () => ({
  status: 'running', currentStep: 'impl', iteration: 'B', flowSnapshot,
  iterations: [{ name: 'A', branch: 'feat/a' }, { name: 'B', branch: 'feat/b' }],
  steps: [
    entry('plan', null, 'done', 0, 2),
    entry('impl', 'A', 'done', 2, 10),
    entry('verify', 'A', 'done', 10, 12, { vars: { 'tests.result': 'pass' } }),
    entry('pr', 'A', 'done', 12, 13, { summary: 'Opened https://github.com/o/r/pull/308' }),
    { ...entry('done', 'A', 'done', 13, 13), segments: [] },
    entry('impl', 'B', 'running', 13),
  ],
});

test('iterationsOf gives each iteration its own time, tests result, PR link and status', () => {
  const [a, b] = iterationsOf(run(), Date.parse(T(20)));
  assert.deepEqual({ ...a, totals: a.totals.total }, {
    name: 'A', branch: 'feat/a', status: 'done', totals: 660, tests: 'pass', pr: 'https://github.com/o/r/pull/308', current: false,
  });
  assert.deepEqual({ ...b, totals: b.totals.total }, {
    name: 'B', branch: 'feat/b', status: 'running', totals: 420, tests: null, pr: null, current: true,
  });
  assert.deepEqual(iterationsOf({ steps: [] }), []);
});

test('runForIteration keeps shared stages and that iteration only', () => {
  const a = runForIteration(run(), 'A');
  assert.deepEqual(a.steps.map((s) => s.id), ['plan', 'impl', 'verify', 'pr', 'done']);
  assert.equal(a.currentStep, null);
  const ga = toGraph(a);
  assert.equal(ga.nodes.find((n) => n.id === 'done').data.status, 'done');
  assert.equal(ga.nodes.find((n) => n.id === 'impl').data.active, false);
  const b = runForIteration(run(), 'B');
  assert.deepEqual(b.steps.map((s) => s.id), ['plan', 'impl']);
  const gb = toGraph(b);
  assert.equal(gb.nodes.find((n) => n.id === 'impl').data.active, true);
  assert.equal(gb.nodes.find((n) => n.id === 'verify').data.status, 'pending');
  assert.equal(runForIteration(run(), null).steps.length, 6);
});

test('unreported stages show their status and no taken edge into them', () => {
  const r = {
    status: 'done', currentStep: null, flowSnapshot,
    steps: [entry('plan', null, 'done', 0, 1), entry('impl', null, 'unreported', 1, 5), { ...entry('verify', null, 'unreported', 5, 5), segments: [] }],
  };
  const g = toGraph(r);
  assert.equal(g.nodes.find((n) => n.id === 'verify').data.status, 'unreported');
  assert.equal(g.edges.find((e) => e.source === 'impl' && e.target === 'verify').data.taken, false);
});

test('the edge into the stage that was open at finish stays taken', () => {
  const r = {
    status: 'done', currentStep: null, flowSnapshot,
    steps: [entry('plan', null, 'done', 0, 1), entry('impl', null, 'unreported', 1, 5)],
  };
  assert.equal(toGraph(r).edges.find((e) => e.source === 'plan' && e.target === 'impl').data.taken, true);
});
