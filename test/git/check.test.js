import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repository } from '../../cli/git/repository.js';
import { checkGit, publishBranch } from '../../cli/git/check.js';

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-git-'));
  const cwd = path.join(home, 'checkout');
  fs.mkdirSync(cwd);
  const repo = repository(cwd);
  const { git } = repo;
  git('init', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.org');
  git('config', 'commit.gpgsign', 'false');
  git('init', '--bare', '../remote.git');
  git('remote', 'add', 'origin', '../remote.git');
  function commit(value) {
    fs.writeFileSync(path.join(cwd, 'file.txt'), value);
    git('add', 'file.txt');
    git('commit', '-m', 'test: ' + value);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('base');
  git('push', 'origin', 'main');
  const prs = [];
  const open = () => ({ state: 'OPEN', url: 'https://github.com/x/y/pull/42', baseRefName: 'main',
    get headRefOid() { return git('ls-remote', 'origin', 'refs/heads/topic').split(/\s/)[0]; } });
  repo.github = () => ({ list: () => prs, create: () => prs.push(open()) });
  return { repo, git, cwd, base, prs, open, commit, check: opts => checkGit({ cwd, home, repo, ...opts }) };
}

test('dirty main, untracked topic, unpublished main and protected branches are never published', () => {
  const { check, git, cwd, commit, repo } = setup();
  const nested = path.join(cwd, 'nested');
  fs.mkdirSync(nested);
  assert.throws(() => repository(nested).inspect(), /root of the intended project/);
  assert.equal(check().canContinue, true);
  fs.writeFileSync(path.join(cwd, 'new'), 'new');
  assert.equal(check().reason, 'dirty');
  git('switch', '-c', 'topic');
  assert.equal(check().reason, 'dirty');
  git('switch', 'main');
  git('add', 'new');
  commit('main ahead');
  assert.equal(check().reason, 'local_main_ahead_or_diverged');
  assert.throws(() => publishBranch(repo, repo.inspect()), /Protected/);
});

test('publish previous work once, persist stop, update same PR, resume explicitly', () => {
  const { check, git, commit, prs } = setup();
  git('switch', '-c', 'topic');
  const a = commit('one');
  assert.equal(check().reason, 'review_previous');
  const first = check({ reviewed: a });
  assert.equal(first.reason, 'previous_pr');
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(check().url, first.url);
  assert.equal(check({ resume: true }).canContinue, true);
  git('switch', 'topic');
  assert.equal(check().reason, 'previous_pr');
  check({ resume: true });
  git('switch', 'topic');
  const b = commit('two');
  assert.equal(check({ reviewed: a }).reason, 'review_previous');
  assert.equal(check({ reviewed: b }).url, first.url);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].headRefOid, b);
});

test('merged head including squash switches to main, later local changes need a new review', () => {
  const { check, base, git, commit, prs } = setup();
  git('switch', '-c', 'topic');
  assert.ok(check().canContinue);
  git('switch', 'topic');
  const sha = commit('squashed');
  prs.push({ state: 'MERGED', baseRefName: 'main', headRefOid: sha, mergeCommit: { oid: base } });
  assert.ok(check().canContinue);
  git('switch', 'topic');
  commit('later');
  assert.equal(check().reason, 'review_previous');
});

test('divergent remote and mismatched PR fail closed', () => {
  const { git, check, commit, prs } = setup();
  git('switch', '-c', 'elsewhere');
  commit('remote');
  git('push', 'origin', 'HEAD:topic');
  git('switch', '-c', 'topic', 'main');
  const reviewed = commit('local');
  assert.throws(() => check({ reviewed }), /diverged/);
  prs.push({ state: 'OPEN', baseRefName: 'other' });
  assert.throws(() => check({ reviewed }), /Ambiguous/);
  assert.equal(git('branch', '--show-current'), 'topic');
});
