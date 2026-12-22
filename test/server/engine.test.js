import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'yaml';
import { firstStage, initialState, nextStage } from '../../server/flow/engine.js';
import { guardedFlow } from '../../server/flow/workflow.js';

const load = () => parse(fs.readFileSync(new URL('../../skills/agent-flow-preview/flow.yaml', import.meta.url), 'utf8'));
const flow = load();

// Walk the flow: each entry of `script` is a report (step defaults to current).
function walk(f, script) {
  let d = firstStage(f);
  let state = initialState(f);
  const directives = [d];
  const decisions = [];
  for (const rep of script) {
    if (d.kind === 'end') break;
    const r = nextStage(f, state, { step: d.step, status: 'done', ...rep });
    d = r.directive;
    state = r.state;
    directives.push(d);
    decisions.push(...r.gateDecisions);
  }
  return { directives, decisions, state };
}
const pass = { vars: { 'tests.result': 'pass' } };
const fail = { status: 'failed', vars: { 'tests.result': 'fail' } };
const advanceTo = (step) => {
  const script = {
    gather: [],
    plan: [{}],
    impl: [{}, {}, {}],
    verify: [{}, {}, {}, {}],
    review: [{}, {}, {}, {}, pass],
  }[step];
  return walk(flow, script).directives.at(-1);
};

test('happy path reaches pull request before done', () => {
  const { directives } = walk(flow, [{}, {}, {}, {}, pass, {}, {}, {}, {}]);
  assert.deepEqual(directives.map((d) => d.step), ['gather', 'plan', 'git_prep', 'impl', 'verify', 'review', 'summary', 'commit', 'pull_request', 'done']);
  assert.equal(directives.at(-1).kind, 'end');
  assert.equal(directives.at(-1).notify, false);
});

test('plan runs on high subagent with effort high', () => {
  const d = advanceTo('plan');
  assert.equal(d.subagent, 'agentflow-high');
  assert.equal(d.effort, 'high');
  assert.equal(d.tier, 'high');
});

test('impl runs in main session; effort absent', () => {
  const d = advanceTo('impl');
  assert.equal(d.subagent, null);
  assert.equal(d.tier, 'inherit');
  assert.ok(!('effort' in d));
});

test('verify runs on low', () => assert.equal(advanceTo('verify').subagent, 'agentflow-low'));

test('first stage and initial state agree', () => {
  const d = firstStage(flow);
  assert.equal(d.step, 'gather');
  assert.equal(d.attempt, 1);
  assert.deepEqual(initialState(flow), { current: 'gather', vars: {}, attempts: { gather: 1 } });
});

test('four fixes escalate from mid to high before stop_notify', () => {
  const { directives } = walk(flow, [{}, {}, {}, {}, ...Array(9).fill(fail)]);
  const tail = directives.slice(4).map((d) => [d.step, d.tier, d.attempt]);
  assert.deepEqual(tail, [
    ['verify', 'low', 1],
    ['fix', 'mid', 1],
    ['verify', 'low', 2],
    ['fix', 'high', 2],
    ['verify', 'low', 3],
    ['fix', 'high', 3],
    ['verify', 'low', 4],
    ['fix', 'high', 4],
    ['verify', 'low', 5],
    ['stop_notify', undefined, undefined],
  ]);
  const last = directives.at(-1);
  assert.equal(last.kind, 'end');
  assert.equal(last.notify, true);
  assert.equal(directives.find((d) => d.step === 'fix').subagent, 'agentflow-mid');
});

test('passing tests resets attempts', () => {
  const { directives, state } = walk(flow, [{}, {}, {}, {}, fail, {}, pass]);
  assert.deepEqual(directives.map((d) => d.step), ['gather', 'plan', 'git_prep', 'impl', 'verify', 'fix', 'verify', 'review']);
  assert.deepEqual(state.attempts, { review: 1 });
  // a later loop starts at fix attempt 1 again
  const r = nextStage(flow, { ...state, current: 'verify' }, { step: 'verify', status: 'failed', vars: { 'tests.result': 'fail' } });
  assert.equal(r.directive.step, 'fix');
  assert.equal(r.directive.attempt, 1);
  assert.equal(r.directive.tier, 'mid');
});

test('gate decisions are reported', () => {
  const r = nextStage(flow, initialStateAt('verify'), { step: 'verify', status: 'done', vars: { 'tests.result': 'fail' } });
  assert.deepEqual(r.gateDecisions[0], { gate: 'tests_ok', var: 'tests.result', value: 'fail', op: 'is', operand: 'pass', result: 'no' });
  assert.deepEqual(r.gateDecisions[1], { gate: 'retries_left', var: 'attempt', value: 0, op: 'lt', operand: 4, result: 'yes' });
  assert.equal(r.directive.step, 'fix');
});

function initialStateAt(step) {
  return { current: step, vars: {}, attempts: { [step]: 1 } };
}

test('failed without vars before tests gate sets tests.result=fail', () => {
  const r = nextStage(flow, initialStateAt('verify'), { step: 'verify', status: 'failed' });
  assert.equal(r.state.vars['tests.result'], 'fail');
  assert.equal(r.directive.step, 'fix');
});

test('failed without vars elsewhere routes normally', () => {
  const r = nextStage(flow, initialStateAt('gather'), { step: 'gather', status: 'failed' });
  assert.equal(r.directive.step, 'plan');
  assert.ok(!('tests.result' in r.state.vars));
});

test('deviation recorded and accepted', () => {
  const r = nextStage(flow, initialStateAt('verify'), { step: 'review', status: 'done' });
  assert.deepEqual(r.deviation, { expected: 'verify', reported: 'review' });
  assert.equal(r.directive.step, 'summary');
  const ok = nextStage(flow, initialStateAt('verify'), { step: 'verify', status: 'done', vars: pass.vars });
  assert.ok(!('deviation' in ok));
});

test('git stages are on and carry instructions', () => {
  const afterPlan = nextStage(flow, initialStateAt('plan'), { step: 'plan', status: 'done' });
  assert.equal(afterPlan.directive.step, 'git_prep');
  assert.match(afterPlan.directive.instructions, /dirty/);
  const afterSummary = nextStage(flow, initialStateAt('summary'), { step: 'summary', status: 'done' });
  assert.equal(afterSummary.directive.step, 'commit');
  assert.match(afterSummary.directive.instructions, /secrets/);
});

test('tests and review stages carry the quality rules', () => {
  const toVerify = nextStage(flow, initialStateAt('impl'), { step: 'impl', status: 'done' });
  assert.equal(toVerify.directive.step, 'verify');
  assert.match(toVerify.directive.instructions, /failed before the fix/);
  assert.match(toVerify.directive.instructions, /real local API/);
  const toReview = nextStage(flow, initialStateAt('verify'), { step: 'verify', status: 'done', vars: pass.vars });
  assert.equal(toReview.directive.step, 'review');
  assert.match(toReview.directive.instructions, /new, read-only subagent/);
  assert.match(toReview.directive.instructions, /payments, billing, auth, tokens or keys/);
  assert.match(toReview.directive.instructions, /whole test suite/);
  assert.match(toReview.directive.instructions, /uncommitted/);
  assert.match(toReview.directive.instructions, /never edit code in this stage/);
});

test('a failed review leads to Fix only in the guarded flow', () => {
  const guarded = guardedFlow(flow, true);
  for (const id of ['verify', 'review']) assert.equal(guarded.steps[id].instructions, flow.steps[id].instructions);
  const report = { step: 'review', status: 'failed', vars: { 'review.result': 'fail' } };
  assert.equal(nextStage(guarded, initialStateAt('review'), report).directive.step, 'fix');
  assert.equal(nextStage(flow, initialStateAt('review'), report).directive.step, 'summary');
});

test('disabled stages are skipped', () => {
  const f = {
    start: 'a',
    steps: {
      a: { type: 'stage', title: 'A', next: 'b' },
      b: { type: 'stage', title: 'B', enabled: false, next: 'c' },
      c: { type: 'end', title: 'C' },
    },
  };
  const r = nextStage(f, initialState(f), { step: 'a', status: 'done' });
  assert.equal(r.directive.step, 'c');
  assert.equal(r.directive.kind, 'end');
});

test('does not mutate input state or flow', () => {
  const f = load();
  const frozen = JSON.parse(JSON.stringify(f));
  const s = { current: 'verify', vars: { a: 1 }, attempts: { verify: 1 } };
  const copy = JSON.parse(JSON.stringify(s));
  nextStage(f, s, { step: 'verify', status: 'done', vars: { 'tests.result': 'pass' } });
  assert.deepEqual(s, copy);
  assert.deepEqual(f, frozen);
});

test('stage.duration gate uses report.durationSeconds', () => {
  const f = {
    start: 'a',
    steps: {
      a: { type: 'stage', title: 'A', next: 'g' },
      g: { type: 'gate', title: 'G', when: { var: 'stage.duration', gt: 10 }, yes: 'slow', no: 'fast' },
      slow: { type: 'end', title: 'Slow' },
      fast: { type: 'end', title: 'Fast' },
    },
  };
  const s = initialState(f);
  assert.equal(nextStage(f, s, { step: 'a', status: 'done', durationSeconds: 30 }).directive.step, 'slow');
  assert.equal(nextStage(f, s, { step: 'a', status: 'done', durationSeconds: 3 }).directive.step, 'fast');
});

test('loop guard ends a gateless-by-config loop', () => {
  const f = {
    start: 'g1',
    steps: {
      a: { type: 'stage', title: 'A', next: 'g1' },
      g1: { type: 'gate', title: 'G1', when: { var: 'x', is: 1 }, yes: 'g2', no: 'g2' },
      g2: { type: 'gate', title: 'G2', when: { var: 'x', is: 1 }, yes: 'g1', no: 'g1' },
    },
  };
  const d = firstStage(f);
  assert.equal(d.kind, 'end');
  assert.equal(d.title, 'Flow loop guard');
  const r = nextStage(f, { current: 'x', vars: {}, attempts: {} }, { step: 'a', status: 'done' });
  assert.equal(r.directive.title, 'Flow loop guard');
  assert.equal(r.gateDecisions.length, 50);
});

test('remainingStages follows the shortest path to a normal end', async () => {
  const { remainingStages, restartAt } = await import('../../server/flow/engine.js');
  const flow = {
    start: 'a',
    steps: {
      a: { type: 'stage', title: 'A', next: 'g' },
      g: { type: 'gate', title: 'G', when: { var: 'tests.result', is: 'pass' }, yes: 'b', no: 'c' },
      c: { type: 'stage', title: 'C', next: 'g' },
      b: { type: 'stage', title: 'B', next: 'off' },
      off: { type: 'stage', title: 'Off', next: 'end', enabled: false },
      stop: { type: 'end', title: 'Stop', notify: true },
      end: { type: 'end', title: 'End' },
    },
  };
  assert.deepEqual(remainingStages(flow, 'a'), ['a', 'b']);
  assert.deepEqual(remainingStages(flow, 'end'), []);
  assert.deepEqual(remainingStages(flow, 'nope'), []);
  const r = restartAt(flow, { current: 'end', vars: { x: 1 }, attempts: { a: 3 } }, 'a');
  assert.equal(r.directive.step, 'a');
  assert.equal(r.directive.attempt, 1);
  assert.deepEqual(r.state.vars, {});
});
