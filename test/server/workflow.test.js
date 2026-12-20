import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTools } from '../../server/mcp/tools.js';

const pluginRoot = fileURLToPath(new URL('../../', import.meta.url));
const criterion = { id: 'list', description: 'List returns all records', verification: 'test' };
const ready = { 'git.ready': true };
const passed = { 'tests.result': 'pass' };

function ok(result) {
  assert.equal(result.ok, true, result.message);
  return result;
}

function blocked(result, reason) {
  assert.equal(result.error, 'workflow_blocked', JSON.stringify(result));
  assert.match(result.message, reason);
}

async function start(t, { publish = false, maxParallel = 2 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-workflow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = {
    AGENTFLOW_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'claude'),
    CURSOR_CONFIG_DIR: path.join(dir, 'cursor'), AGENTFLOW_NO_OPEN: '1',
  };
  fs.mkdirSync(env.AGENTFLOW_HOME);
  fs.writeFileSync(path.join(env.AGENTFLOW_HOME, 'settings.yaml'), `version: 2\nagents: { max_parallel: ${maxParallel} }\n`);
  const project_dir = path.join(dir, 'project');
  fs.mkdirSync(project_dir);
  const connect = () => createTools({
    pluginRoot, env, deps: { ensureBoard: async () => ({ url: 'http://127.0.0.1:8787' }) },
  });
  let tools = connect();
  const result = ok(await tools.flow_start({ title: 'List records', tool: 'codex-cli', project_dir, publish }));
  const { run_id, staging_dir } = result;
  assert.equal(result.directive.step, 'git_check');
  assert.equal(result.publish, publish);
  assert.equal(result.max_parallel, maxParallel);
  const step = (step, vars, status = 'done') => tools.flow_step({ run_id, step, status, vars });
  const advance = async (id, next, vars, status) => {
    const out = ok(await step(id, vars, status));
    assert.equal(out.directive.step, next);
    return out;
  };
  const goal = (criteria = [criterion], reason) => tools.flow_goal({ run_id, title: 'List records', criteria, reason });
  const toGoal = async () => {
    await advance('git_check', 'gather', ready);
    await advance('gather', 'goal');
  };
  const toPlan = async () => {
    await toGoal();
    ok(await goal());
    await advance('goal', 'plan');
  };
  const implement = async () => {
    await advance('plan', 'git_prep', { 'plan.needs_answers': false });
    await advance('git_prep', 'impl');
  };
  const proof = (id, kind = 'test', criterionId = criterion.id) => {
    const source = path.join(staging_dir, id + '.txt');
    fs.writeFileSync(source, 'PASS list returns all records');
    return tools.flow_evidence({ run_id, source, kind, id, criterionId, label: 'List result' });
  };
  return {
    result, step, advance, goal, toGoal, toPlan, implement, proof,
    event: (type, id, data = {}) => tools.flow_event({ run_id, type, data: { id, ...data } }),
    finish: (status = 'done', remaining) => tools.flow_finish({ run_id, status, remaining }),
    status: () => tools.flow_status({ run_id }),
    restart: () => { tools = connect(); },
  };
}

test('v2 requires Git readiness and a measurable goal, including after restart', async (t) => {
  const f = await start(t);
  blocked(await f.step('git_check'), /Git Check/);
  blocked(await f.step('git_check', { 'git.ready': 'true' }), /Git Check/);
  blocked(await f.step('gather'), /git_check/);
  blocked(await f.finish('done', 'unreported'), /required stages/);
  blocked(await f.finish('done', 'skipped'), /required stages/);
  await f.toGoal();
  blocked(await f.step('goal'), /flow_goal/);
  assert.equal((await f.goal([])).error, 'invalid_input');
  blocked(await f.goal([criterion, criterion]), /Duplicate/);
  ok(await f.goal());
  blocked(await f.goal(), /reason/);
  const revised = { ...criterion, description: 'List includes new records' };
  ok(await f.goal([revised], 'Confirm newly added records too'));
  f.restart();
  const resumed = ok(await f.status());
  assert.equal(resumed.current, 'goal');
  assert.equal(resumed.expected_next, 'flow_step step=goal');
  assert.equal(resumed.goal.criteria[0].description, revised.description);
  assert.equal(resumed.staging_dir, f.result.staging_dir);
  await f.advance('goal', 'plan');
});

test('publish false archives a verified change without commit or PR and cannot bypass proof', async (t) => {
  const f = await start(t, { publish: false });
  await f.toPlan();
  await f.implement();
  await f.advance('impl', 'verify');
  blocked(await f.step('verify'), /tests.result/);
  await f.advance('verify', 'evidence', passed);
  blocked(await f.step('evidence', { 'evidence.result': 'pass' }), /matching evidence/);
  blocked(await f.proof('other', 'test', 'unknown'), /Unknown criterion/);
  ok(await f.proof('response', 'api'));
  blocked(await f.step('evidence'), /matching evidence/);
  ok(await f.proof('list-test'));
  f.restart();
  assert.equal((await f.status()).goal.criteria[0].status, 'passed');
  await f.advance('evidence', 'review');
  await f.advance('review', 'summary');
  await f.advance('summary', 'done');
  blocked(await f.finish('done', 'unreported'), /required stages/);
  const done = ok(await f.finish());
  assert.ok(fs.existsSync(done.report));
  assert.equal(done.pr, undefined);
  const state = ok(await f.status());
  assert.equal(state.status, 'done');
  for (const step of ['commit', 'pull_request']) {
    assert.equal(state.stages.find(s => s.step === step).status, 'disabled');
    assert.ok(!state.steps.some(s => s.step === step));
  }
  assert.equal((await f.finish()).error, 'run_finished');
});

test('two fixes are shared across tests, evidence and review, with fresh proof after each fix', async (t) => {
  const f = await start(t);
  await f.toPlan();
  await f.implement();
  await f.advance('impl', 'verify');
  const first = await f.advance('verify', 'fix', passed, 'failed');
  assert.equal(first.attempt, 1);
  await f.advance('fix', 'verify');
  await f.advance('verify', 'evidence', passed);
  ok(await f.proof('original'));
  await f.advance('evidence', 'review');
  const second = await f.advance('review', 'fix', undefined, 'failed');
  assert.equal(second.attempt, 2);
  await f.advance('fix', 'verify');
  await f.advance('verify', 'evidence', passed);
  blocked(await f.step('evidence'), /matching evidence/);
  const stopped = await f.advance('evidence', 'stop_notify', undefined, 'failed');
  assert.equal(stopped.stop.notify, true);
  assert.equal((await f.finish()).error, 'flow_stopped');
  ok(await f.finish('failed'));
  const state = ok(await f.status());
  assert.equal(state.status, 'failed');
  assert.equal(state.steps.filter(s => s.step === 'fix').length, 2);
});

test('agent dependencies, concurrency and waiting survive reconnect and block closing an active stage', async (t) => {
  const f = await start(t, { maxParallel: 2 });
  await f.toPlan();
  const assign = (id, dependsOn = []) => f.event('agent_planned', id, { task: 'Check list', role: id, step: 'impl', dependsOn });
  blocked(await assign('audit', ['missing']), /dependency/);
  ok(await assign('api'));
  ok(await assign('client', ['api']));
  ok(await assign('tests'));
  ok(await assign('docs'));
  blocked(await f.event('agent_started', 'api'), /assigned stage/);
  await f.implement();
  ok(await f.event('agent_started', 'api'));
  ok(await f.event('agent_started', 'tests'));
  blocked(await f.event('agent_started', 'client'), /Dependency pending/);
  blocked(await f.event('agent_started', 'docs'), /Parallel limit/);
  ok(await f.event('agent_waiting', 'tests'));
  ok(await f.event('agent_started', 'docs'));
  ok(await f.event('agent_completed', 'api', { summary: 'List ready' }));
  ok(await f.event('agent_started', 'client'));
  f.restart();
  const state = ok(await f.status());
  assert.equal(state.current, 'impl');
  assert.deepEqual(state.agents.map(a => a.status), ['completed', 'running', 'waiting', 'running']);
  assert.deepEqual(state.agents[1].dependsOn, ['api']);
  blocked(await f.step('impl'), /pending agents/);
  blocked(await f.event('agent_started', 'tests'), /Parallel limit/);
  ok(await f.event('agent_completed', 'docs'));
  ok(await f.event('agent_started', 'tests'));
  ok(await f.event('agent_completed', 'tests'));
  ok(await f.event('agent_cancelled', 'client'));
  await f.advance('impl', 'verify');
});

test('aborting cancels running and planned agents and rejects further progress', async (t) => {
  const f = await start(t);
  await f.toPlan();
  ok(await f.event('agent_started', 'planner', { role: 'Planner', task: 'Check scope' }));
  ok(await f.event('agent_planned', 'ui', { role: 'UI', task: 'Render list', step: 'impl', parentId: 'planner' }));
  ok(await f.finish('aborted'));
  f.restart();
  const state = ok(await f.status());
  assert.equal(state.status, 'aborted');
  assert.equal(state.current, null);
  assert.equal(state.agents.length, 2);
  assert.ok(state.agents.every(a => a.status === 'cancelled' && a.endedAt));
  assert.equal((await f.event('agent_progress', 'planner')).error, 'run_finished');
});
