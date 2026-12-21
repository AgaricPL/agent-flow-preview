import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { finalizeReport, registerEvidence, retrospective, verifyEvidence } from '../../server/features/index.js';
import { listFeatures } from '../../server/features/storage.js';
import { startBoardServer } from '../../server/board/http.js';
import { RunStore } from '../../server/runs/store.js';

function setup() {
  const home = fs.mkdtempSync(path.join(tmpdir(), 'af-feature-'));
  const runsDir = path.join(home, 'runs');
  const store = new RunStore(runsDir);
  const run = store.create({ skill: 's', tool: 'cursor', title: '<script>oops</script>', projectDir: '/demo/app' });
  const dir = path.join(home, 'staging', run.project, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const source = path.join(dir, 'result.json');
  fs.writeFileSync(source, JSON.stringify({ Authorization: 'Bearer sensitive', Cookie: 'sensitive', ok: true }));
  const input = { id: 'E1', kind: 'test', label: 'Integration', criterionId: 'C1', source };
  return { home, runsDir, store, run, dir, input };
}

test('standalone feature is safely rendered, redacted and searchable after the run is pruned', () => {
  const { home, store, run, input } = setup();
  const custom = path.join(home, 'Pamięć projektów');
  fs.writeFileSync(path.join(home, 'settings.yaml'), JSON.stringify({ version: 2, features: { directory: custom } }));
  run.evidence = [registerEvidence(home, run, input)];
  run.goal = { title: 'Export', criteria: [{ id: 'C1', description: 'Download', status: 'passed', evidence: ['E1'] }] };
  run.passes = [{ iteration: 'Earlier', goal: run.goal, pr: { url: 'https://github.com/account/repo/pull/41' } }];
  run.goalHistory = [{ goal: run.goal, reason: 'User requested a scope change' }];
  run.steps = [{ id: 'verify', files: [{ path: 'my-file.js' }], vars: { 'tests.result': 'pass' } }];
  run.task = 'token=sensitive\nAuthorization: Bearer sensitive';
  run.status = 'done';
  run.pr = { url: 'https://github.com/account/repo/pull/42', branch: 'feat/download', sha: '123abc' };
  const report = finalizeReport(home, run);
  assert.equal(report, path.join(custom, run.project, run.id, 'index.html'));
  const html = fs.readFileSync(report, 'utf8');
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="tests\/E1.json"/);
  assert.match(html, /href="#ev-E1"/);
  assert.match(html, /pull\/42/);
  assert.match(html, /pull\/41/);
  assert.match(html, /User requested a scope change/);
  assert.match(html, /my-file.js/);
  assert.doesNotMatch(html, /<script>|sensitive/);
  const folder = path.dirname(report);
  const testResult = fs.readFileSync(path.join(folder, 'tests', 'E1.json'), 'utf8');
  assert.deepEqual(JSON.parse(testResult), { Authorization: '***', Cookie: '***', ok: true });
  for (const file of ['feature.json', 'goal.json', 'summary.md', 'retrospective.json']) {
    assert.doesNotMatch(fs.readFileSync(path.join(folder, file), 'utf8'), /sensitive/);
  }
  assert.equal(store.prune(60, Date.now() + 61 * 86400000), 1);
  const [feature] = listFeatures(home);
  assert.equal(feature.pr.url, run.pr.url);
  assert.ok(feature.sizeBytes > Buffer.byteLength(html));
  assert.equal(feature.folder, folder);
  assert.equal(finalizeReport(home, run), report);
  assert.throws(() => finalizeReport(home, { ...run, createdAt: 'other' }), /another run/);
});

test('rejects external files, malformed media, aliases, duplicate IDs and stale evidence', () => {
  const { home, run, dir, input } = setup();
  const external = path.join(home, 'private.json');
  fs.writeFileSync(external, 'secret');
  for (const change of [{ source: external }, { source: 'result.json' }, { id: '..' }, { id: 'a/b' },
    { id: 'A:secret' }, { id: 'con' }, { kind: 'screenshot' }]) {
    assert.throws(() => registerEvidence(home, run, { ...input, ...change }));
  }
  const broken = path.join(dir, 'broken.png');
  fs.writeFileSync(broken, 'not a screenshot');
  assert.throws(() => registerEvidence(home, run, { ...input, source: broken, kind: 'screenshot' }), /Unrecognized/);
  run.evidence = [registerEvidence(home, run, input)];
  assert.throws(() => registerEvidence(home, run, input), /Duplicate/);
  verifyEvidence(home, run);
  fs.writeFileSync(path.join(home, 'features', run.project, run.id, run.evidence[0].path), '{}');
  assert.throws(() => verifyEvidence(home, run), /Evidence changed/);
});

test('links cannot redirect evidence to another folder', (t) => {
  const { home, run, dir, input } = setup();
  const external = fs.mkdtempSync(path.join(tmpdir(), 'af-other-'));
  const original = path.join(external, 'private.json');
  fs.writeFileSync(original, '{"other":true}');
  const alias = path.join(dir, 'alias');
  const hardlink = path.join(dir, 'copy.json');
  try {
    fs.symlinkSync(external, alias, 'junction');
    fs.linkSync(original, hardlink);
  } catch (e) {
    if (e.code === 'EPERM') return t.skip('Link creation is unavailable in this sandbox.');
    throw e;
  }
  assert.throws(() => registerEvidence(home, run, { ...input, source: path.join(alias, 'private.json') }), /without links/);
  assert.throws(() => registerEvidence(home, run, { ...input, source: hardlink }), /without links/);
});

test('the board streams live and archived evidence with ranges, and refuses unrelated files', async (t) => {
  const { home, runsDir, store, run, input } = setup();
  run.evidence = [registerEvidence(home, run, input)];
  store.update(run.project, run.id, (r) => { r.evidence = run.evidence; });
  const board = await startBoardServer({ port: 0, runsDir, webDir: path.join(home, 'web') });
  t.after(() => board.close());
  const api = 'http://127.0.0.1:' + board.port + '/api/';
  const feature = api + 'features/' + run.project + '/' + run.id + '/';
  const media = feature + run.evidence[0].path;
  assert.equal((await fetch(media)).status, 200);
  assert.deepEqual(await (await fetch(api + 'features')).json(), []);
  const report = finalizeReport(home, { ...run, status: 'failed' });
  const reportFolder = path.dirname(report);
  fs.writeFileSync(path.join(reportFolder, 'tests', 'secret.json'), 'secret');
  const response = await fetch(media, { headers: { Range: 'bytes=0-4' } });
  assert.equal(response.status, 206);
  assert.equal((await response.text()).length, 5);
  assert.equal((await fetch(media, { headers: { Range: 'bytes=9999-' } })).status, 416);
  assert.equal((await fetch(feature + 'index.html')).status, 200);
  for (const path of ['tests/secret.json', 'tests%2f..%2fsecret.txt', 'feature.json', 'staging/private']) {
    assert.equal((await fetch(feature + path)).status, 404);
  }
  assert.equal((await fetch(api + 'features', { method: 'POST' })).status, 405);
  const [archived] = await (await fetch(api + 'features')).json();
  assert.equal(archived.status, 'failed');
  const settings = await (await fetch(api + 'settings')).json();
  assert.equal(settings.features.directory, path.join(home, 'features'));
  assert.equal(settings.archiveBytes, archived.sizeBytes);
  assert.equal(settings.options.port, 8787);
  assert.equal(settings.tools, undefined);
});

test('elapsed time is distinct from parallel agent time. Repeated commands omit arguments', () => {
  const startedAt = '2026-01-02T12:00:00Z';
  const endedAt = '2026-01-02T12:05:00Z';
  const command = 'npm test --sensitive';
  const result = retrospective({
    createdAt: startedAt, finishedAt: endedAt,
    agents: Array(3).fill({ startedAt, endedAt }),
    steps: [
      { id: 'verify', commands: [command, command], approvals: [{ command }, { command }], vars: { 'tests.result': 'fail' },
        segments: [{ kind: 'waiting_approval', startedAt, endedAt }] },
      { id: 'fix', status: 'done' },
    ],
  });
  assert.equal(result.metrics.totalSeconds, 300);
  assert.equal(result.metrics.agentSeconds, 900);
  assert.equal(result.metrics.approvalSeconds, 300);
  assert.equal(result.metrics.repeatedCommands, 1);
  assert.equal(result.metrics.fixes, 1);
  assert.equal(result.metrics.failures, 1);
  assert.equal(result.metrics.tokens, undefined);
  assert.ok(result.recommendations.length >= 3);
  assert.doesNotMatch(JSON.stringify(result), /sensitive/);
});

test('HTML and Markdown distinguish local work from unconfirmed publication and link the PR', () => {
  const {home, run} = setup();
  for (const [publish, pr, message] of [
    [false, undefined, 'Local only'],
    [true, undefined, 'No pull request confirmed'],
    [true, {url:'https://github.com/account/repo/pull/42'}, 'View pull request'],
  ]) {
    const file = finalizeReport(home, {...run, publish, pr});
    for (const name of [file, path.join(path.dirname(file),'summary.md')]) {
      const body = fs.readFileSync(name,'utf8');
      assert.ok(body.includes(message));
      assert.equal(body.includes('Local only'), !publish);
      if (pr) assert.ok(body.includes(pr.url));
    }
  }
});
