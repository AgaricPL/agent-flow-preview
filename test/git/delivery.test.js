import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../server/config/load.js';
import { delivery } from '../../cli/delivery.js';
import { repository } from '../../cli/git/repository.js';
import { createTools } from '../../server/mcp/tools.js';

const pluginRoot = fileURLToPath(new URL('../../', import.meta.url));
const url = 'https://github.com/example/local/pull/42';

function ok(result) {
  assert.equal(result.ok, true, result.message);
  return result;
}

async function verifiedChange(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-delivery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'checkout');
  fs.mkdirSync(cwd);
  const repo = repository(cwd);
  const { git } = repo;
  git('init', '-b', 'main');
  git('config', 'user.name', 'Delivery Test');
  git('config', 'user.email', 'test@example.org');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', path.join(dir, 'no-hooks'));
  git('init', '--bare', '../remote.git');
  git('remote', 'add', 'origin', '../remote.git');
  git('commit', '--allow-empty', '-m', 'test: initialize repository');
  git('push', 'origin', 'main');
  const base = git('rev-parse', 'HEAD');
  const requests = [];
  const remoteHead = branch => git('ls-remote', '--heads', 'origin', 'refs/heads/' + branch).split(/\s/)[0];
  repo.github = () => ({
    list: branch => requests.filter(p => p.branch === branch),
    create(branch, draft, title, body) {
      requests.push({ state: 'OPEN', url, branch, baseRefName: 'main', headRefOid: remoteHead(branch), draft, title, body });
    },
  });
  const env = {
    AGENTFLOW_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'claude'),
    CURSOR_CONFIG_DIR: path.join(dir, 'cursor'), AGENTFLOW_NO_OPEN: '1',
  };
  const { settings } = loadConfig({ pluginRoot, projectDir: cwd, skill: 'agent-flow-preview', tool: 'codex-cli', env });
  const runGit = (...args) => delivery('git', args, { env, settings, cwd, repo });
  const tools = createTools({
    pluginRoot, env, deps: { ensureBoard: async () => ({ url: 'http://127.0.0.1:8787' }) },
  });
  const { run_id, staging_dir } = ok(await tools.flow_start({
    protocol: 2, tool: 'codex-cli', title: 'Export CSV', project_dir: cwd, publish: true,
  }));
  async function advance(step, expected, vars, summary) {
    const res = ok(await tools.flow_step({ run_id, step, status: 'done', vars, summary }));
    assert.equal(res.directive.step, expected);
  }
  const check = runGit('check');
  assert.equal(check.canContinue, true);
  assert.equal(check.sha, base);
  await advance('git_check', 'gather', { 'git.ready': check.canContinue });
  await advance('gather', 'goal');
  ok(await tools.flow_goal({
    run_id, title: 'Export CSV', criteria: [{ id: 'value', description: 'CSV includes item', verification: 'test' }],
  }));
  await advance('goal', 'plan');
  await advance('plan', 'git_prep', { 'plan.needs_answers': false });
  git('switch', '-c', 'topic');
  await advance('git_prep', 'impl');
  const stage = value => {
    fs.writeFileSync(path.join(cwd, 'export.csv'), value);
    git('add', 'export.csv');
  };
  stage('item,42');
  await advance('impl', 'verify', undefined, 'Add CSV export');
  const verified = runGit('verify', run_id);
  assert.equal(verified.branch, 'topic');
  assert.equal(verified.tree, git('write-tree'));
  assert.equal(git('show', ':export.csv'), 'item,42');
  await advance('verify', 'evidence', { 'tests.result': 'pass' }, 'Checked exported value');
  const source = path.join(staging_dir, 'result.json');
  fs.writeFileSync(source, JSON.stringify({expected:'item,42', actual:git('show', ':export.csv')}));
  ok(await tools.flow_evidence({ run_id, source, id: 'result', kind: 'test', criterionId: 'value', label: 'CSV assertion' }));
  await advance('evidence', 'review');
  await advance('review', 'summary', undefined, 'Reviewed sample data');
  await advance('summary', 'commit', undefined, 'CSV available');
  const commit = () => runGit('commit', run_id, 'feat: export CSV');
  const publish = () => runGit('publish', run_id);
  return { tools, run_id, base, git, commit, publish, stage, advance, verified, requests, remoteHead };
}

test('v2 commits the verified tree, pushes to a local origin and archives the confirmed ready-for-review PR', async (t) => {
  const f = await verifiedChange(t);
  const { run_id, tools, git } = f;
  const { sha } = f.commit();
  assert.equal(sha, git('rev-parse', 'HEAD'));
  assert.equal(git('rev-parse', 'HEAD^{tree}'), f.verified.tree);
  await f.advance('commit', 'pull_request');
  const premature = await tools.flow_step({ run_id, step: 'pull_request', status: 'done' });
  assert.equal(premature.error, 'workflow_blocked');
  assert.equal(f.remoteHead('topic'), '');
  const pr = f.publish();
  assert.deepEqual(pr, { sha, url, branch: 'topic' });
  assert.equal(f.remoteHead('topic'), sha);
  assert.equal(f.remoteHead('main'), f.base);
  assert.equal(f.requests.length, 1);
  const [request] = f.requests;
  assert.equal(request.draft, false);
  assert.equal(request.title, 'Export CSV');
  for (const text of ['CSV available', 'Add CSV export', 'CSV includes item', 'Reviewed sample data', 'Checked exported value']) {
    assert.ok(request.body.includes(text), text);
  }
  await f.advance('pull_request', 'done');
  const done = ok(await tools.flow_finish({ run_id, status: 'done', summary: 'Exported items to CSV' }));
  assert.deepEqual(done.pr, pr);
  assert.ok(fs.readFileSync(done.report, 'utf8').includes(url));
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(done.report), 'feature.json'), 'utf8'));
  assert.deepEqual(manifest.pr, pr);
  assert.equal(manifest.status, 'done');
});

test('v2 blocks staged changes after verification before commit and before push', async (t) => {
  const f = await verifiedChange(t);
  f.stage('item,unverified');
  assert.throws(f.commit, /contents since verification/);
  assert.equal(f.git('rev-parse', 'HEAD'), f.base);
  f.stage('item,42');
  const { sha } = f.commit();
  await f.advance('commit', 'pull_request');
  f.stage('item,changed-after-commit');
  assert.throws(f.publish, /contents since verification/);
  assert.equal(f.git('rev-parse', 'HEAD'), sha);
  assert.equal(f.remoteHead('topic'), '');
  assert.equal(f.requests.length, 0);
  assert.equal((await f.tools.flow_status({ run_id: f.run_id })).pr, undefined);
});
