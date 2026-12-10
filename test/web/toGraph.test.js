import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toGraph } from '../../web/src/flow/toGraph.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/home-demo/runs/demo-shop-2340ba31');
const load = (name) => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
const live = () => load('20261207T100000-add-csv-export-to-reports');
const done = () => load('20261207T083000-fix-pagination-on-orders-list');
const edge = (g, s, t) => g.edges.find((e) => e.source === s && e.target === t);
const node = (g, id) => g.nodes.find((n) => n.id === id);

test('one node per flow step with its type', () => {
  const g = toGraph(live());
  assert.equal(g.nodes.length, 14);
  assert.equal(node(g, 'plan').type, 'stage');
  assert.equal(node(g, 'tests_ok').type, 'gate');
  assert.equal(node(g, 'done').type, 'end');
  assert.equal(node(g, 'plan').data.title, 'Plan');
});

test('edges for next/yes/no, gate edges labelled', () => {
  const g = toGraph(live());
  assert.equal(edge(g, 'impl', 'verify').label, undefined);
  assert.equal(edge(g, 'tests_ok', 'review').label, 'yes');
  assert.equal(edge(g, 'tests_ok', 'retries_left').label, 'no');
  assert.equal(edge(g, 'retries_left', 'fix').label, 'yes');
  assert.equal(edge(g, 'fix', 'verify').data.kind, 'next');
  assert.equal(g.edges.length, 14);
});

test('taken edges follow step order and gate decisions', () => {
  const g = toGraph(live());
  assert.equal(edge(g, 'tests_ok', 'retries_left').data.taken, true);
  assert.equal(edge(g, 'verify', 'tests_ok').data.taken, true);
  assert.equal(edge(g, 'retries_left', 'fix').data.taken, true);
  assert.equal(edge(g, 'plan', 'git_prep').data.taken, true);
  assert.equal(edge(g, 'git_prep', 'impl').data.taken, true);
  assert.equal(edge(g, 'tests_ok', 'review').data.taken, false);
  assert.equal(edge(g, 'fix', 'verify').data.taken, false);
});

test('edge into the current step is live; only one', () => {
  const g = toGraph(live());
  assert.equal(live().currentStep, 'fix');
  assert.equal(edge(g, 'retries_left', 'fix').data.live, true);
  assert.equal(g.edges.filter((e) => e.data.live).length, 1);
  assert.equal(node(g, 'fix').data.active, true);
  assert.equal(node(g, 'fix').data.status, 'running');
  assert.equal(node(g, 'verify').data.active, false);
});

test('disabled stages flagged, node data carries status, totals, tier, model', () => {
  const g = toGraph(live());
  assert.equal(node(g, 'commit').data.disabled, true);
  assert.equal(node(g, 'git_prep').data.disabled, true);
  assert.equal(node(g, 'plan').data.disabled, false);
  const plan = node(g, 'plan').data;
  assert.equal(plan.status, 'done');
  assert.equal(plan.tier, 'high');
  assert.equal(plan.model, 'opus');
  assert.equal(plan.attempt, 1);
  assert.equal(plan.durationSeconds, 175);
  assert.deepEqual(plan.totals, { agent: 80, waiting_answer: 95, waiting_approval: 0, idle: 0, total: 175 });
  assert.equal(node(g, 'review').data.status, 'pending');
  assert.equal(node(g, 'tests_ok').data.decision, 'no');
});

test('finished run: loop counted, attempt from latest entry, no live edge', () => {
  const g = toGraph(done());
  const verify = node(g, 'verify').data;
  assert.equal(verify.attempt, 2);
  assert.equal(verify.entries, 2);
  assert.equal(verify.durationSeconds, 115);
  assert.equal(edge(g, 'fix', 'verify').data.taken, true);
  assert.equal(edge(g, 'tests_ok', 'review').data.taken, true);
  assert.equal(edge(g, 'pull_request', 'done').data.taken, true);
  assert.equal(edge(g, 'retries_left', 'stop_notify').data.taken, false);
  assert.equal(node(g, 'tests_ok').data.decision, 'yes');
  assert.equal(g.edges.filter((e) => e.data.live).length, 0);
  assert.equal(g.nodes.filter((n) => n.data.active).length, 0);
});

test('open segments count up to now when given', () => {
  const run = live();
  const g = toGraph(run, { now: Date.parse('2026-12-07T10:12:00Z') });
  const fix = node(g, 'fix').data;
  assert.ok(fix.totals.agent > 0);
  assert.equal(toGraph(run).nodes.find((n) => n.id === 'fix').data.totals.total, 0);
});

test('tolerates a run without snapshot or steps', () => {
  assert.deepEqual(toGraph({}), { nodes: [], edges: [] });
  const g = toGraph({ flowSnapshot: { steps: { a: { type: 'stage', title: 'A', next: 'missing' } } } });
  assert.equal(g.nodes.length, 1);
  assert.equal(g.edges.length, 0);
});

test('hideDisabled drops disabled stages and re-wires edges through them', () => {
  const g = toGraph(live(), { hideDisabled: true });
  assert.equal(g.nodes.length, 11);
  for (const id of ['git_prep', 'commit', 'pull_request']) assert.equal(node(g, id), undefined, id);
  assert.ok(g.nodes.every((n) => !n.data.disabled));
  // No edge touches a hidden node; the chain is replaced by one edge.
  const ids = new Set(g.nodes.map((n) => n.id));
  assert.ok(g.edges.every((e) => ids.has(e.source) && ids.has(e.target)));
  assert.equal(g.edges.length, 11);
  const planImpl = edge(g, 'plan', 'impl');
  assert.equal(planImpl.data.kind, 'next');
  assert.equal(planImpl.label, undefined);
  assert.deepEqual(planImpl.data.via, ['git_prep']);
  assert.equal(planImpl.data.taken, true); // plan -> git_prep -> impl were both taken
  const summaryDone = edge(g, 'summary', 'done');
  assert.deepEqual(summaryDone.data.via, ['commit', 'pull_request']);
  assert.equal(summaryDone.data.taken, false);
  // Unaffected edges keep their state; the live edge stays live.
  assert.equal(edge(g, 'retries_left', 'fix').data.live, true);
  assert.equal(g.edges.filter((e) => e.data.live).length, 1);
  // Every visible node except the start has an incoming edge: the graph stays connected.
  for (const n of g.nodes) if (n.id !== 'gather') assert.ok(g.edges.some((e) => e.target === n.id), n.id);
});

test('hideDisabled keeps the default off and carries live through a hidden chain', () => {
  assert.equal(toGraph(live()).nodes.length, 14);
  const run = live();
  // A run whose current step is impl, reached from plan through the disabled git_prep.
  run.steps = run.steps.filter((s) => ['gather', 'plan'].includes(s.id));
  run.steps.push({ id: 'impl', status: 'running', segments: [{ kind: 'agent', startedAt: '2026-12-07T10:05:00Z' }] });
  run.currentStep = 'impl';
  const g = toGraph(run, { hideDisabled: true });
  assert.equal(edge(g, 'plan', 'impl').data.live, true);
  assert.equal(edge(g, 'plan', 'impl').data.taken, true);
  assert.equal(g.edges.filter((e) => e.data.live).length, 1);
});

test('hideDisabled keeps a disabled stage that has run entries', () => {
  const run = live();
  run.steps.push({ id: 'commit', status: 'done', segments: [] });
  const g = toGraph(run, { hideDisabled: true });
  assert.ok(node(g, 'commit'));
  assert.ok(edge(g, 'summary', 'commit'));
  assert.deepEqual(edge(g, 'commit', 'done').data.via, ['pull_request']);
});
