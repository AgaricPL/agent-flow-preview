import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTools } from '../../server/mcp/tools.js';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pick = (o, ...keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

function setup({ ensureBoard } = {}) {
  const tmp = mkdtempSync(join(os.tmpdir(), 'afp-tools-'));
  const env = {
    AGENTFLOW_HOME: join(tmp, 'home'),
    CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
    CURSOR_CONFIG_DIR: join(tmp, 'cursor'),
    AGENTFLOW_NO_OPEN: '1',
  };
  const tmpProj = join(tmp, 'proj');
  const clock = { t: Date.parse('2026-12-07T10:00:00Z') };
  const boardCalls = [];
  const deps = {
    now: () => new Date(clock.t),
    ensureBoard: ensureBoard ?? (async (opts) => { boardCalls.push(opts); return { url: 'http://127.0.0.1:8787', owner: true, opened: false, close: async () => {} }; }),
  };
  // Exercise the existing protocol contract for clients installed before v2.
  const startLegacy = () => {
    const client = createTools({ pluginRoot, env, deps });
    return { ...client, flow_start: input => client.flow_start({ protocol: 1, ...input }) };
  };
  const tools = startLegacy();
  const runFile = (runId) => {
    const [project, id] = runId.split('/');
    return JSON.parse(readFileSync(join(env.AGENTFLOW_HOME, 'runs', project, `${id}.json`), 'utf8'));
  };
  const tick = (s) => { clock.t += s * 1000; };
  // A new server process (next agent session) over the same home and tool dir.
  const restart = startLegacy;
  return { tmp, env, tmpProj, tools, deps, runFile, tick, boardCalls, restart };
}

test('flow_start returns first directive, board url and creates run', async () => {
  const { tools, tmpProj, runFile, env, boardCalls } = setup();
  const r = await tools.flow_start({ title: 'Add feature', project_dir: tmpProj });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.directive.step, 'gather');
  assert.equal(r.directive.kind, 'stage');
  assert.match(r.run_id, /\//);
  assert.equal(r.board_url, 'http://127.0.0.1:8787');
  assert.equal(r.project, r.run_id.split('/')[0]);
  assert.equal(r.agents_reload_needed, true);
  assert.ok(Array.isArray(r.warnings));
  assert.equal(r.stages.length, 14);
  assert.deepEqual(r.stages.find((s) => s.step === 'commit'), { step: 'commit', title: 'Commit', type: 'stage', enabled: true });
  assert.equal(r.open_board, undefined);
  assert.equal(boardCalls[0].open, undefined);
  assert.deepEqual(r.stages.find((s) => s.step === 'tests_ok'), { step: 'tests_ok', title: 'Tests passed?', type: 'gate', enabled: true });
  // agents written into the temp tool dir
  assert.deepEqual(readdirSync(join(env.CLAUDE_CONFIG_DIR, 'agents')).sort(), ['agentflow-high.md', 'agentflow-low.md', 'agentflow-mid.md']);
  // board options
  assert.equal(boardCalls[0].basePort, 8787);
  assert.equal(boardCalls[0].runsDir, join(env.AGENTFLOW_HOME, 'runs'));
  assert.equal(boardCalls[0].webDir, join(pluginRoot, 'dist', 'web'));
  assert.equal(boardCalls[0].home, env.AGENTFLOW_HOME);
  assert.equal(boardCalls[0].version, JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8')).version);
  // run file
  const run = runFile(r.run_id);
  assert.equal(run.status, 'running');
  assert.equal(run.currentStep, 'gather');
  assert.equal(run.title, 'Add feature');
  assert.equal(run.steps.length, 1);
  assert.equal(run.steps[0].id, 'gather');
  assert.equal(run.steps[0].status, 'running');
  assert.equal(run.steps[0].modelConfigured, 'session');
  assert.equal(run.steps[0].segments[0].kind, 'agent');
  assert.equal(run.steps[0].segments[0].startedAt, '2026-12-07T10:00:00.000Z');
  assert.ok(run.engine && run.engine.current === 'gather');
  assert.ok(run.flowSnapshot.steps.gather);
});

test('each transition is appended to the run log and redacted', async () => {
  const { tools, tmpProj, env, runFile } = setup();
  const r = await tools.flow_start({ title: 'Log me', project_dir: tmpProj });
  await tools.flow_step({
    run_id: r.run_id, step: 'gather', status: 'done',
    summary: 'token=abc123 looked',
  });
  await tools.flow_event({ run_id: r.run_id, type: 'note', data: { text: 'kept' } });
  const [project, id] = r.run_id.split('/');
  const text = readFileSync(join(env.AGENTFLOW_HOME, 'runs', project, `${id}.log`), 'utf8');
  assert.match(text, /start gather/);
  assert.match(text, /step gather done → plan/);
  assert.match(text, /token=\*\*\*/);
  assert.doesNotMatch(text, /abc123/);
  assert.match(text, /note plan {2}kept/);
  const run = runFile(r.run_id);
  assert.equal(run.journal.length, 3);
  assert.equal(run.journal[1].next, 'plan');
});

test('second flow_start reports no reload when agents unchanged', async () => {
  const { tools, tmpProj } = setup();
  await tools.flow_start({ title: 'One', project_dir: tmpProj });
  const r = await tools.flow_start({ title: 'Two', project_dir: tmpProj });
  assert.equal(r.ok, true);
  assert.equal(r.agents_reload_needed, false);
});

test('cursor with inherit models stays on the session and warns', async () => {
  const { tools, tmpProj, env, boardCalls } = setup();
  mkdirSync(env.AGENTFLOW_HOME, { recursive: true });
  writeFileSync(join(env.AGENTFLOW_HOME, 'settings.yaml'), [
    'version: 1',
    'tools:',
    '  cursor:',
    '    models: { high: inherit, mid: inherit, low: inherit }',
    '',
  ].join('\n'));
  const r = await tools.flow_start({ title: 'X', project_dir: tmpProj, tool: 'cursor' });
  assert.equal(r.ok, true);
  assert.equal(r.agents_reload_needed, false);
  assert.match(r.open_board, /IDE browser/);
  assert.equal(typeof boardCalls[0].open, 'function');
  assert.ok(r.warnings.some((w) => w.message === 'cursor model tiers are inherit; stages run in the main session until tools.cursor.models is set in ~/.agentflow/settings.yaml'));
  assert.equal(existsSync(join(env.CLAUDE_CONFIG_DIR, 'agents')), false);
  assert.equal(existsSync(join(env.CURSOR_CONFIG_DIR, 'agents')), false);
  const p = await tools.flow_step({ run_id: r.run_id, step: 'gather', status: 'done' });
  assert.equal(p.directive.step, 'plan');
  assert.equal(p.directive.subagent, null);
});

test('cursor flow_start writes only cursor agents and routes after a new process', async () => {
  const { env, tmpProj, restart } = setup();
  mkdirSync(env.AGENTFLOW_HOME, { recursive: true });
  writeFileSync(join(env.AGENTFLOW_HOME, 'settings.yaml'), [
    'version: 1',
    'tools:',
    '  cursor:',
    '    models: { high: composer-high, mid: composer-mid, low: composer-low }',
    '',
  ].join('\n'));
  const first = restart();
  const r = await first.flow_start({ title: 'Cursor', project_dir: tmpProj, tool: 'cursor' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.agents_reload_needed, true);
  assert.deepEqual(readdirSync(join(env.CURSOR_CONFIG_DIR, 'agents')).sort(), ['agentflow-high.md', 'agentflow-low.md', 'agentflow-mid.md']);
  assert.equal(existsSync(join(env.CLAUDE_CONFIG_DIR, 'agents')), false);
  assert.match(readFileSync(join(env.CURSOR_CONFIG_DIR, 'agents', 'agentflow-low.md'), 'utf8'), /^model: composer-low$/m);
  const next = restart();
  const started = await next.flow_start({ title: 'Cursor 2', project_dir: tmpProj, tool: 'cursor' });
  const step = await next.flow_step({ run_id: started.run_id, step: 'gather', status: 'done' });
  assert.equal(step.directive.step, 'plan');
  assert.equal(step.directive.subagent, 'agentflow-high');
  const [project, id] = started.run_id.split('/');
  const run = JSON.parse(readFileSync(join(env.AGENTFLOW_HOME, 'runs', project, `${id}.json`), 'utf8'));
  assert.equal(run.steps.at(-1).modelConfigured, 'composer-high');
});

test('claude flow_start does not write cursor agents', async () => {
  const { tools, tmpProj, env } = setup();
  await tools.flow_start({ title: 'Claude', project_dir: tmpProj, tool: 'claude-code' });
  assert.equal(existsSync(join(env.CURSOR_CONFIG_DIR, 'agents')), false);
});

test('antigravity still skips generation', async () => {
  const { tools, tmpProj } = setup();
  const r = await tools.flow_start({ title: 'A', project_dir: tmpProj, tool: 'antigravity' });
  assert.ok(r.warnings.some((w) => /antigravity/.test(w.message) && /not generated/.test(w.message)));
});

test('full loop with one failure escalates and records timings', async () => {
  const { tools: warm, tmpProj, runFile, tick, restart } = setup();
  await warm.flow_start({ title: 'Warm', project_dir: tmpProj }); // a previous session generated the agent files
  const tools = restart();
  const s = await tools.flow_start({ title: 'Loop', project_dir: tmpProj });
  const id = s.run_id;
  tick(10);
  let r = await tools.flow_step({ run_id: id, step: 'gather', status: 'done' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.directive.step, 'plan');
  assert.equal(r.directive.subagent, 'agentflow-high');
  tick(20);
  r = await tools.flow_step({ run_id: id, step: 'plan', status: 'done', vars: { 'plan.needs_answers': false }, model_used: 'opus' });
  assert.equal(r.directive.step, 'git_prep');
  tick(1);
  r = await tools.flow_step({ run_id: id, step: 'git_prep', status: 'done' });
  assert.equal(r.directive.step, 'impl');
  tick(30);
  r = await tools.flow_step({ run_id: id, step: 'impl', status: 'done', files: [{ path: 'src/a.js', change: 'modified' }] });
  assert.equal(r.directive.step, 'verify');
  assert.equal(r.directive.tier, 'low');
  tick(5);
  r = await tools.flow_step({ run_id: id, step: 'verify', status: 'failed', vars: { 'tests.result': 'fail' } });
  assert.equal(r.directive.step, 'fix');
  assert.equal(r.directive.tier, 'mid');
  assert.equal(r.attempt, 1);
  assert.deepEqual(r.gate_decisions.map((g) => [g.gate, g.result]), [['tests_ok', 'no'], ['retries_left', 'yes']]);
  tick(15);
  r = await tools.flow_step({ run_id: id, step: 'fix', status: 'done' });
  assert.equal(r.directive.step, 'verify');
  assert.equal(r.attempt, 2);
  tick(4);
  r = await tools.flow_step({ run_id: id, step: 'verify', status: 'done', vars: { 'tests.result': 'pass' } });
  assert.equal(r.directive.step, 'review');
  assert.equal(r.stop, undefined);

  const run = runFile(id);
  assert.deepEqual(run.steps.map((x) => x.id), ['gather', 'plan', 'git_prep', 'impl', 'verify', 'fix', 'verify', 'review']);
  assert.deepEqual(run.steps.map((x) => x.status), ['done', 'done', 'done', 'done', 'failed', 'done', 'done', 'running']);
  assert.deepEqual(run.steps.map((x) => x.durationSeconds), [10, 20, 1, 30, 5, 15, 4, undefined]);
  assert.equal(run.steps[1].modelConfigured, 'opus');
  assert.equal(run.steps[1].modelUsed, 'opus');
  assert.equal(run.steps[5].modelConfigured, 'sonnet');
  assert.equal(run.steps[5].tier, 'mid');
  assert.equal(run.steps[4].modelConfigured, 'haiku');
  assert.deepEqual(run.steps[3].files, [{ path: 'src/a.js', change: 'modified' }]);
  assert.equal(run.steps[4].gateDecisions.length, 2);
  assert.equal(run.currentStep, 'review');

  const st = await tools.flow_status({ run_id: id });
  assert.equal(st.ok, true);
  assert.equal(st.current, 'review');
  assert.deepEqual(st.steps[0], { step: 'gather', status: 'done', attempt: 1, totals: { agent: 10, waiting_answer: 0, waiting_approval: 0, idle: 0, total: 10 } });
  assert.equal(st.steps.length, 8);
});

test('two failures end the flow with a stop notice', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Stop', project_dir: tmpProj });
  for (const step of ['gather', 'plan', 'git_prep', 'impl']) await tools.flow_step({ run_id: id, step, status: 'done' });
  await tools.flow_step({ run_id: id, step: 'verify', status: 'failed' });
  await tools.flow_step({ run_id: id, step: 'fix', status: 'done' });
  await tools.flow_step({ run_id: id, step: 'verify', status: 'failed' });
  await tools.flow_step({ run_id: id, step: 'fix', status: 'done' });
  const r = await tools.flow_step({ run_id: id, step: 'verify', status: 'failed' });
  assert.equal(r.ok, true);
  assert.equal(r.directive.kind, 'end');
  assert.equal(r.directive.step, 'stop_notify');
  assert.deepEqual(r.stop, { title: 'Stopped — needs you', notify: true });
  const run = runFile(id);
  assert.equal(run.status, 'running'); // closed only by flow_finish
  assert.equal(run.currentStep, 'stop_notify');
  const f = await tools.flow_finish({ run_id: id, status: 'failed', summary: 'tests still failing', unfixed: ['test a'] });
  assert.equal(f.ok, true);
  assert.equal(runFile(id).status, 'failed');
});

test('normal end returns end directive without stop and keeps the summary on Done', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Done', project_dir: tmpProj });
  for (const step of ['gather', 'plan', 'git_prep', 'impl']) await tools.flow_step({ run_id: id, step, status: 'done' });
  await tools.flow_step({ run_id: id, step: 'verify', status: 'done', vars: { 'tests.result': 'pass' } });
  await tools.flow_step({ run_id: id, step: 'review', status: 'done' });
  await tools.flow_step({ run_id: id, step: 'summary', status: 'done' });
  await tools.flow_step({ run_id: id, step: 'commit', status: 'done' });
  const r = await tools.flow_step({ run_id: id, step: 'pull_request', status: 'done' });
  assert.equal(r.directive.kind, 'end');
  assert.equal(r.directive.step, 'done');
  assert.equal(r.stop, undefined);
  await tools.flow_finish({ run_id: id, status: 'done', summary: 'shipped', unfixed: ['token'] });
  const run = runFile(id);
  assert.equal(run.summary, 'shipped');
  assert.deepEqual(run.unfixed, ['token']);
  assert.equal(run.steps.find((s) => s.id === 'done').summary, 'shipped');
});

test('deviation is recorded but accepted', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Dev', project_dir: tmpProj });
  const r = await tools.flow_step({ run_id: id, step: 'impl', status: 'done' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.deviation, { expected: 'gather', reported: 'impl' });
  assert.equal(r.directive.step, 'verify');
  const run = runFile(id);
  assert.equal(run.deviations.length, 1);
  assert.equal(run.deviations[0].reported, 'impl');
});

test('deviation closes the active stage and gives the reported stage real timing', async () => {
  const { tools, tmpProj, runFile, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Dev2', project_dir: tmpProj });
  tick(10);
  await tools.flow_step({ run_id: id, step: 'impl', status: 'done' });
  tick(100);
  let run = runFile(id);
  assert.deepEqual(run.steps.map((x) => [x.id, x.status]), [['gather', 'skipped'], ['impl', 'done'], ['verify', 'running']]);
  assert.equal(run.steps.filter((x) => x.status === 'running').length, 1);
  assert.ok(run.steps[0].segments.every((x) => x.endedAt));
  assert.equal(run.steps[1].durationSeconds, 10);
  assert.deepEqual(run.steps[1].segments.map((x) => [x.kind, x.startedAt, x.endedAt]), [['agent', '2026-12-07T10:00:00.000Z', '2026-12-07T10:00:10.000Z']]);
  const st = await tools.flow_status({ run_id: id });
  assert.equal(st.steps[0].totals.total, 0);
  assert.equal(st.steps[1].totals.agent, 10);
  // re-reporting an already finished step: the running verify is closed, not leaked
  await tools.flow_step({ run_id: id, step: 'impl', status: 'done' });
  run = runFile(id);
  assert.equal(run.steps.filter((x) => x.status === 'running').length, 1);
  assert.equal(run.steps[2].status, 'skipped');
  assert.equal(run.steps[3].id, 'impl');
  assert.equal(run.steps[3].durationSeconds, 100);
});

test('first-generation run does not name subagents the session has not loaded', async () => {
  const { tools, tmpProj, runFile } = setup();
  const s = await tools.flow_start({ title: 'Fresh', project_dir: tmpProj });
  assert.equal(s.agents_reload_needed, true);
  const r = await tools.flow_step({ run_id: s.run_id, step: 'gather', status: 'done' });
  assert.equal(r.directive.step, 'plan');
  assert.equal(r.directive.subagent, null);
  assert.equal(runFile(s.run_id).steps[1].modelConfigured, 'session');
});

test('agent files written by this process stay unloaded for later runs of the same process', async () => {
  const { tools, tmpProj, runFile, restart } = setup();
  const first = await tools.flow_start({ title: 'First', project_dir: tmpProj });
  assert.equal(first.agents_reload_needed, true);
  const second = await tools.flow_start({ title: 'Second', project_dir: tmpProj });
  assert.equal(second.ok, true, second.message);
  assert.equal(second.agents_reload_needed, false);
  const r = await tools.flow_step({ run_id: second.run_id, step: 'gather', status: 'done' });
  assert.equal(r.directive.step, 'plan');
  assert.equal(r.directive.subagent, null);
  const run = runFile(second.run_id);
  assert.deepEqual(run.agentsLoaded, { high: false, mid: false, low: false });
  assert.equal(run.steps[1].modelConfigured, 'session');
  // The next session (new process) has the files loaded.
  const next = await restart().flow_start({ title: 'Next', project_dir: tmpProj });
  assert.deepEqual(runFile(next.run_id).agentsLoaded, { high: true, mid: true, low: true });
});

test('tier whose file is user-owned is not routed to a subagent', async () => {
  const { tools: warm, tmpProj, env, runFile, restart } = setup();
  await warm.flow_start({ title: 'Warm', project_dir: tmpProj });
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'agents', 'agentflow-high.md'), 'my own agent\n');
  const tools = restart();
  const s = await tools.flow_start({ title: 'User file', project_dir: tmpProj });
  assert.equal(s.agents_reload_needed, false);
  let r = await tools.flow_step({ run_id: s.run_id, step: 'gather', status: 'done' });
  assert.equal(r.directive.step, 'plan');
  assert.equal(r.directive.subagent, null);
  assert.equal(runFile(s.run_id).steps[1].modelConfigured, 'session');
  await tools.flow_step({ run_id: s.run_id, step: 'plan', status: 'done' });
  await tools.flow_step({ run_id: s.run_id, step: 'git_prep', status: 'done' });
  r = await tools.flow_step({ run_id: s.run_id, step: 'impl', status: 'done' });
  assert.equal(r.directive.step, 'verify');
  assert.equal(r.directive.subagent, 'agentflow-low');
  assert.equal(runFile(s.run_id).steps.find((step) => step.id === 'verify').modelConfigured, 'haiku');
});

test('flow_start prunes runs older than retention_days', async () => {
  const { tools, tmpProj, env } = setup();
  const dir = join(env.AGENTFLOW_HOME, 'runs', 'old-proj-00000000');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'old.json'), JSON.stringify({ id: 'old', updatedAt: '2026-09-01T00:00:00.000Z' }));
  writeFileSync(join(dir, 'recent.json'), JSON.stringify({ id: 'recent', updatedAt: '2026-11-01T00:00:00.000Z' }));
  const r = await tools.flow_start({ title: 'Prune', project_dir: tmpProj });
  assert.equal(r.ok, true);
  assert.deepEqual(readdirSync(dir), ['recent.json']);
});

test('unknown run_id returns error object', async () => {
  const { tools } = setup();
  assert.deepEqual(pick(await tools.flow_step({ run_id: 'x/y', step: 'gather', status: 'done' }), 'ok', 'error'), { ok: false, error: 'unknown_run' });
  assert.deepEqual(pick(await tools.flow_status({ run_id: 'nope' }), 'ok', 'error'), { ok: false, error: 'unknown_run' });
  assert.deepEqual(pick(await tools.flow_event({ run_id: '../x/y', type: 'note' }), 'ok', 'error'), { ok: false, error: 'unknown_run' });
  assert.deepEqual(pick(await tools.flow_finish({ run_id: 'a/b', status: 'done' }), 'ok', 'error'), { ok: false, error: 'unknown_run' });
});

test('step after finish returns run_finished', async () => {
  const { tools, tmpProj } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Fin', project_dir: tmpProj });
  const f = await tools.flow_finish({ run_id: id, status: 'aborted' });
  assert.deepEqual(f, { ok: true, board_url: 'http://127.0.0.1:8787' });
  assert.deepEqual(pick(await tools.flow_step({ run_id: id, step: 'gather', status: 'done' }), 'ok', 'error'), { ok: false, error: 'run_finished' });
  assert.deepEqual(pick(await tools.flow_event({ run_id: id, type: 'note', data: { text: 'x' } }), 'ok', 'error'), { ok: false, error: 'run_finished' });
  assert.deepEqual(pick(await tools.flow_finish({ run_id: id, status: 'done' }), 'ok', 'error'), { ok: false, error: 'run_finished' });
  const st = await tools.flow_status({ run_id: id });
  assert.equal(st.ok, true);
  assert.equal(st.status, 'aborted');
  assert.equal(st.current, null);
  assert.equal(st.steps[0].status, 'aborted');
});

test('board failure does not fail flow_start', async () => {
  const { tools, tmpProj } = setup({ ensureBoard: () => { throw new Error('x'); } });
  const r = await tools.flow_start({ title: 'No board', project_dir: tmpProj });
  assert.equal(r.ok, true);
  assert.equal(r.board_url, null);
  assert.ok(r.warnings.some((w) => /board/i.test(w.message)));
});

test('agent generation failure is a warning, not an error', async () => {
  const { tools, tmpProj, deps } = setup();
  deps.generateAgents = () => { throw new Error('EACCES'); };
  const r = await tools.flow_start({ title: 'No agents', project_dir: tmpProj });
  assert.equal(r.ok, true);
  assert.equal(r.agents_reload_needed, false);
  assert.ok(r.warnings.some((w) => /EACCES/.test(w.message)));
});

test('board is started once and reused while owned', async () => {
  const { tools, tmpProj, boardCalls } = setup();
  await tools.flow_start({ title: 'A', project_dir: tmpProj });
  await tools.flow_start({ title: 'B', project_dir: tmpProj });
  assert.equal(boardCalls.length, 1);
});

test('commands are redacted in run file', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Red', project_dir: tmpProj });
  await tools.flow_step({ run_id: id, step: 'gather', status: 'done', commands: ['curl -H "Authorization: Bearer abc" x?token=123'], summary: 'used password=hunter2' });
  await tools.flow_event({ run_id: id, type: 'approval_wait', data: { command: 'deploy --api_key=SECRETVALUE' } });
  const text = JSON.stringify(runFile(id));
  assert.ok(!text.includes('abc"'));
  assert.ok(!text.includes('123'));
  assert.ok(!text.includes('hunter2'));
  assert.ok(!text.includes('SECRETVALUE'));
  const run = runFile(id);
  assert.deepEqual(run.steps[0].commands, ['curl -H "Authorization: Bearer ***" x?token=***']);
});

test('title, task, vars string values and model_used are redacted before persistence', async () => {
  const { tools, tmpProj, runFile, env } = setup();
  const s = await tools.flow_start({ title: 'Rotate token=TITLESECRET now', task: 'use password=TASKSECRET', project_dir: tmpProj });
  assert.equal(s.ok, true, s.message);
  assert.doesNotMatch(s.run_id, /titlesecret/i);
  await tools.flow_step({
    run_id: s.run_id, step: 'gather', status: 'done',
    vars: { 'tests.result': 'pass', note: 'api_key=VARSECRET', n: 3, b: true },
    model_used: 'sk-MODELSECRET0123456789abcd',
  });
  const run = runFile(s.run_id);
  const text = JSON.stringify(run);
  for (const secret of ['TITLESECRET', 'TASKSECRET', 'VARSECRET', 'MODELSECRET']) assert.ok(!text.includes(secret), secret);
  assert.equal(run.title, 'Rotate token=*** now');
  assert.equal(run.steps[0].modelUsed, '***');
  const listed = readdirSync(join(env.AGENTFLOW_HOME, 'runs', s.project)).join(' ');
  assert.doesNotMatch(listed, /titlesecret/i);
});

test('question/answer events create waiting_answer segment', async () => {
  const { tools, tmpProj, runFile, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'QA', project_dir: tmpProj });
  await tools.flow_step({ run_id: id, step: 'gather', status: 'done' });
  tick(10);
  let r = await tools.flow_event({ run_id: id, type: 'question', data: { questions: ['Which DB?', 'Keep API?'] } });
  assert.deepEqual(pick(r, 'ok', 'current_step', 'expected_next'), { ok: true, current_step: 'plan', expected_next: 'flow_step step=plan' });
  tick(5);
  r = await tools.flow_event({ run_id: id, type: 'answer', data: { answers: ['Postgres', 'yes'] } });
  assert.equal(r.ok, true);
  tick(3);
  await tools.flow_step({ run_id: id, step: 'plan', status: 'done' });
  const plan = runFile(id).steps[1];
  assert.deepEqual(plan.segments.map((s) => s.kind), ['agent', 'waiting_answer', 'agent']);
  assert.ok(plan.segments.every((s) => s.endedAt));
  assert.equal(plan.questions.length, 2);
  assert.equal(plan.questions[0].text, 'Which DB?');
  assert.equal(plan.questions[0].answer, 'Postgres');
  const st = await tools.flow_status({ run_id: id });
  assert.deepEqual(st.steps[1].totals, { agent: 13, waiting_answer: 5, waiting_approval: 0, idle: 0, total: 18 });
});

test('approval events record wait time', async () => {
  const { tools, tmpProj, runFile, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Ap', project_dir: tmpProj });
  tick(2);
  await tools.flow_event({ run_id: id, type: 'approval_wait', data: { command: 'npm install' } });
  tick(7);
  await tools.flow_event({ run_id: id, type: 'approval_done', data: { command: 'npm install' } });
  await tools.flow_event({ run_id: id, type: 'note', data: { text: 'checked lockfile' } });
  const step = runFile(id).steps[0];
  assert.deepEqual(step.segments.map((s) => s.kind), ['agent', 'waiting_approval', 'agent']);
  assert.equal(step.segments[1].detail, 'npm install');
  assert.deepEqual(step.approvals, [{ command: 'npm install', waitSeconds: 7 }]);
  assert.equal(step.notes[0].text, 'checked lockfile');
});

test('invalid input returns invalid_input', async () => {
  const { tools, tmpProj } = setup();
  assert.deepEqual(pick(await tools.flow_start({ project_dir: tmpProj }), 'ok', 'error'), { ok: false, error: 'invalid_input' });
  assert.deepEqual(pick(await tools.flow_start({ title: 't', project_dir: tmpProj, skill: '../evil' }), 'ok', 'error'), { ok: false, error: 'invalid_input' });
  assert.deepEqual(pick(await tools.flow_step({ run_id: 'a/b', step: 'x', status: 'maybe' }), 'ok', 'error'), { ok: false, error: 'invalid_input' });
});

test('unknown skill returns unknown_skill', async () => {
  const { tools, tmpProj } = setup();
  assert.deepEqual(pick(await tools.flow_start({ title: 't', project_dir: tmpProj, skill: 'no-such-skill' }), 'ok', 'error'), { ok: false, error: 'unknown_skill' });
});

// Drive a run through the given stages, all reported done.
async function walk(tools, id, steps, extra = {}) {
  let r;
  for (const step of steps) {
    r = await tools.flow_step({ run_id: id, step, status: 'done', ...(step === 'verify' ? { vars: { 'tests.result': 'pass' } } : {}), ...extra });
    assert.equal(r.ok, true, r.message);
  }
  return r;
}
const TAIL = ['impl', 'verify', 'review', 'summary', 'commit', 'pull_request'];

test('flow_finish done while a stage is open is refused and names the remaining stages', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Early', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  const f = await tools.flow_finish({ run_id: id, status: 'done', summary: 'all done' });
  assert.equal(f.ok, false);
  assert.equal(f.error, 'flow_incomplete');
  assert.match(f.message, /impl/);
  assert.match(f.message, /Remaining stages: verify \(Tests\), review \(Review\), summary \(Summary\), commit \(Commit\), pull_request \(Pull request\)/);
  assert.match(f.message, /flow_step \(done or skipped\)/);
  assert.match(f.message, /failed\/aborted/);
  assert.doesNotMatch(f.message, /fix/);
  const run = runFile(id);
  assert.equal(run.status, 'running');
  assert.equal(run.steps.find((s) => s.id === 'impl').status, 'running');
  // failed and aborted still close an open flow
  assert.equal((await tools.flow_finish({ run_id: id, status: 'failed' })).ok, true);
  assert.equal(runFile(id).steps.find((s) => s.id === 'impl').status, 'failed');
});

test('flow_finish with remaining marks the open and later stages unreported, never done', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Unrep', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  const f = await tools.flow_finish({ run_id: id, status: 'done', remaining: 'unreported' });
  assert.equal(f.ok, true, f.message);
  const run = runFile(id);
  assert.equal(run.status, 'done');
  assert.deepEqual(run.steps.map((s) => [s.id, s.status]), [
    ['gather', 'done'], ['plan', 'done'], ['git_prep', 'done'], ['impl', 'unreported'],
    ['verify', 'unreported'], ['review', 'unreported'], ['summary', 'unreported'], ['commit', 'unreported'], ['pull_request', 'unreported'],
  ]);
});

test('flow_finish done after the end directive is accepted', async () => {
  const { tools, tmpProj } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Ok', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep', ...TAIL]);
  assert.equal((await tools.flow_finish({ run_id: id, status: 'done' })).ok, true);
});

test('every flow_event answer names the current stage and the expected next call', async () => {
  const { tools, tmpProj, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Remind', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  tick(60);
  let r = await tools.flow_event({ run_id: id, type: 'note', data: { text: 'working' } });
  assert.equal(r.ok, true);
  assert.equal(r.current_step, 'impl');
  assert.equal(r.step_started_at, '2026-12-07T10:00:00.000Z');
  assert.equal(r.expected_next, 'flow_step step=impl');
  assert.equal(r.warning, undefined);
  r = await tools.flow_event({ run_id: id, type: 'deviation', data: { reason: 'x' } });
  assert.equal(r.expected_next, 'flow_step step=impl');
  tick(30 * 60);
  r = await tools.flow_event({ run_id: id, type: 'note', data: { text: 'still working' } });
  assert.match(r.warning, /note does not advance the flow/);
});

test('flow_status after a resume gives current, expected_next and every stage with pending', async () => {
  const { tools, tmpProj, restart } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Resume', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  const st = await restart().flow_status({ run_id: id });
  assert.equal(st.ok, true);
  assert.equal(st.current, 'impl');
  assert.equal(st.expected_next, 'flow_step step=impl');
  assert.deepEqual(st.pending, ['impl', 'verify', 'review', 'summary', 'commit', 'pull_request']);
  const byStep = Object.fromEntries(st.stages.map((s) => [s.step, s.status]));
  assert.deepEqual(byStep, {
    gather: 'done', plan: 'done', git_prep: 'done', impl: 'running', verify: 'pending',
    fix: 'pending', review: 'pending', summary: 'pending', commit: 'pending', pull_request: 'pending',
  });
});

test('two iterations give two sets of stages, each tagged with its iteration', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Iter', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  let r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'A', branch: 'feat/a' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.expected_next, 'flow_step step=impl iteration=A');
  r = await walk(tools, id, TAIL, { iteration: 'A' });
  assert.equal(r.directive.kind, 'end');
  // a stage reported for another iteration is refused
  r = await tools.flow_step({ run_id: id, step: 'impl', status: 'done', iteration: 'B' });
  assert.equal(r.error, 'iteration_mismatch');
  r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'B', branch: 'feat/b' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.directive.step, 'impl');
  assert.equal(r.directive.attempt, 1);
  // a new iteration cannot start while B is in progress
  await walk(tools, id, ['impl'], { iteration: 'B' });
  r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'C' } });
  assert.equal(r.error, 'iteration_in_progress');
  assert.match(r.message, /verify/);
  await walk(tools, id, TAIL.slice(1), { iteration: 'B' });
  assert.equal((await tools.flow_finish({ run_id: id, status: 'done' })).ok, true);

  const run = runFile(id);
  assert.deepEqual(run.iterations.map((i) => [i.name, i.branch]), [['A', 'feat/a'], ['B', 'feat/b']]);
  const ids = (name) => run.steps.filter((s) => s.iteration === name).map((s) => s.id);
  assert.deepEqual(ids('A'), [...TAIL, 'done']);
  assert.deepEqual(ids('B'), [...TAIL, 'done']);
  assert.deepEqual(run.steps.filter((s) => !s.iteration).map((s) => s.id), ['gather', 'plan', 'git_prep']);
  assert.ok(run.steps.every((s) => s.status === 'done'));
  assert.equal(run.steps.find((s) => s.id === 'verify' && s.iteration === 'B').vars['tests.result'], 'pass');
});

test('a long gap between calls counts as idle, not agent time', async () => {
  const { tools, tmpProj, tick, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Idle', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  tick(5 * 60);
  await tools.flow_event({ run_id: id, type: 'note', data: { text: 'branch A pushed' } });
  tick(3 * 3600);
  await tools.flow_step({ run_id: id, step: 'impl', status: 'done' });
  const impl = runFile(id).steps.find((s) => s.id === 'impl');
  const st = await tools.flow_status({ run_id: id });
  const totals = st.steps.find((s) => s.step === 'impl').totals;
  assert.equal(totals.agent, 15 * 60); // 5 min before the note, then 10 min after it
  assert.equal(totals.idle, 3 * 3600 - 10 * 60);
  assert.equal(totals.total, 5 * 60 + 3 * 3600);
  assert.ok(impl.segments.some((s) => s.kind === 'idle'));
});

test('flow_start description leaves the subagent choice to the agent', async () => {
  const { descriptions } = await import('../../server/mcp/tools.js');
  assert.doesNotMatch(descriptions.flow_start, /run that subagent/);
});

test('iteration_start after the first pass ended names that pass instead of mixing it in', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Late', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep', ...TAIL]);
  const r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'B', branch: 'feat/b', previous: { name: 'A', branch: 'feat/a' } } });
  assert.equal(r.ok, true, r.message);
  const run = runFile(id);
  assert.deepEqual(run.iterations.map((i) => [i.name, i.branch]), [['A', 'feat/a'], ['B', 'feat/b']]);
  assert.deepEqual(run.steps.filter((s) => s.iteration === 'A').map((s) => s.id), [...TAIL, 'done']);
  assert.deepEqual(run.steps.filter((s) => !s.iteration).map((s) => s.id), ['gather', 'plan', 'git_prep']);
  // without `previous` the earlier pass is still named, as "1"
  const { run_id: id2 } = await tools.flow_start({ title: 'Late2', project_dir: tmpProj });
  await walk(tools, id2, ['gather', 'plan', 'git_prep', ...TAIL]);
  await tools.flow_event({ run_id: id2, type: 'iteration_start', data: { name: 'B' } });
  assert.deepEqual(runFile(id2).iterations.map((i) => i.name), ['1', 'B']);
});

test('a first iteration started in Plan tags stages only from iterate_from', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Early iter', project_dir: tmpProj });
  await walk(tools, id, ['gather']);
  const r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: ' A ' } });
  assert.equal(r.ok, true, r.message);
  await walk(tools, id, ['plan', 'git_prep', 'impl'], { iteration: 'A' });
  const run = runFile(id);
  assert.deepEqual(run.steps.map((s) => [s.id, s.iteration ?? '-']), [['gather', '-'], ['plan', '-'], ['git_prep', '-'], ['impl', 'A'], ['verify', 'A']]);
});

test('a new iteration does not pass the tests gate on the previous result', async () => {
  const { tools, tmpProj } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Vars', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep']);
  await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'A' } });
  await walk(tools, id, TAIL, { iteration: 'A' });
  await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'B' } });
  await walk(tools, id, ['impl'], { iteration: 'B' });
  const r = await tools.flow_step({ run_id: id, step: 'verify', status: 'done', iteration: 'B' });
  assert.notEqual(r.directive.step, 'review');
});

test('flow_finish with remaining skipped, and idle is not counted while a question waits', async () => {
  const { tools, tmpProj, runFile, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Skip', project_dir: tmpProj });
  await walk(tools, id, ['gather']);
  await tools.flow_event({ run_id: id, type: 'question', data: { questions: ['?'] } });
  tick(3600);
  await tools.flow_event({ run_id: id, type: 'answer', data: { answers: ['!'] } });
  const plan = runFile(id).steps.find((s) => s.id === 'plan');
  assert.ok(!plan.segments.some((s) => s.kind === 'idle'));
  assert.equal((await tools.flow_finish({ run_id: id, status: 'done', remaining: 'skipped' })).ok, true);
  const run = runFile(id);
  assert.ok(run.steps.slice(1).every((s) => s.status === 'skipped'));
  assert.ok(!run.steps.some((s) => s.id === 'fix'));
});

test('after a long gap a stage reported out of order keeps its work time consistent', async () => {
  const { tools, tmpProj, runFile, tick } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'GapDev', project_dir: tmpProj });
  tick(60);
  await tools.flow_event({ run_id: id, type: 'note', data: { text: 'x' } });
  tick(3600);
  await tools.flow_step({ run_id: id, step: 'plan', status: 'done' });
  const run = runFile(id);
  const plan = run.steps.find((s) => s.id === 'plan');
  const st = await tools.flow_status({ run_id: id });
  const totals = st.steps.find((s) => s.step === 'plan').totals;
  assert.equal(totals.total, plan.durationSeconds);
  assert.equal(totals.agent, 60 + 600);
});

test('a stopped flow cannot be restarted by a new iteration or closed as done', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Stopped', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep', 'impl'].slice(0, 3));
  await tools.flow_step({ run_id: id, step: 'impl', status: 'done' });
  for (let i = 0; i < 2; i++) {
    await tools.flow_step({ run_id: id, step: 'verify', status: 'failed' });
    await tools.flow_step({ run_id: id, step: 'fix', status: 'done' });
  }
  const r = await tools.flow_step({ run_id: id, step: 'verify', status: 'failed' });
  assert.equal(r.directive.step, 'stop_notify');
  const it = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'B' } });
  assert.equal(it.error, 'flow_stopped');
  const st = await tools.flow_step({ run_id: id, step: 'verify', status: 'done', vars: { 'tests.result': 'pass' } });
  assert.equal(st.error, 'flow_stopped');
  assert.equal((await tools.flow_status({ run_id: id })).expected_next, 'flow_finish status=failed');
  const f = await tools.flow_finish({ run_id: id, status: 'done' });
  assert.equal(f.error, 'flow_stopped');
  assert.match(f.message, /failed/);
  assert.equal(runFile(id).currentStep, 'stop_notify');
  assert.equal((await tools.flow_finish({ run_id: id, status: 'failed' })).ok, true);
});

test('iteration refusals point at the way forward', async () => {
  const { tools, tmpProj } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Msgs', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep', 'impl']);
  const r = await tools.flow_event({ run_id: id, type: 'iteration_start', data: { name: 'B' } });
  assert.equal(r.error, 'iteration_in_progress');
  assert.doesNotMatch(r.message, /\(current\)/);
  assert.match(r.message, /data\.previous/);
  const m = await tools.flow_step({ run_id: id, step: 'verify', status: 'done', iteration: 'X' });
  assert.equal(m.error, 'iteration_mismatch');
  assert.doesNotMatch(m.message, /after the end directive/);
  assert.equal((await tools.flow_step({ run_id: id, step: 'verify', status: 'done', iteration: '  ' })).error, 'invalid_input');
});

test('a step id that is not a stage is refused and changes nothing', async () => {
  const { tools, tmpProj, runFile } = setup();
  const { run_id: id } = await tools.flow_start({ title: 'Typo', project_dir: tmpProj });
  await walk(tools, id, ['gather', 'plan', 'git_prep', 'impl']);
  const before = runFile(id);
  for (const step of ['tests', 'tests_ok', 'done']) {
    const r = await tools.flow_step({ run_id: id, step, status: 'done' });
    assert.equal(r.error, 'unknown_step', step);
    assert.match(r.message, /flow_step step=verify/);
  }
  const after = runFile(id);
  assert.equal(after.currentStep, 'verify');
  assert.deepEqual(after.steps, before.steps);
  assert.equal((await tools.flow_step({ run_id: id, step: 'verify', status: 'done', vars: { 'tests.result': 'pass' } })).directive.step, 'review');
});
