import path from 'node:path';
import fs from 'node:fs';
import { projectSlug } from '../../server/paths.js';
import { writeFileAtomic } from '../../server/atomic.js';
import { repository, rejectSensitiveFiles } from './repository.js';

const stop = (reason, data = {}) => ({ status: 'stopped', canContinue: false, reason, ...data });

function clean(repo, sha) {
  const state = repo.inspect();
  if (state.files || state.sha !== sha) throw new Error('Checkout changed during Git Check');
  return state;
}

function existing(prs) {
  const open = prs.filter(p => p.state === 'OPEN');
  if (open.length > 1 || open.some(p => p.baseRefName !== 'main')) throw new Error('Ambiguous PR or unexpected base');
  return open[0];
}

export function publishBranch(repo, state, { draft = false, title, body } = {}) {
  const { branch, sha } = state;
  if (['main', 'master'].includes(branch) || branch.startsWith('-')) throw new Error('Protected or invalid branch');
  const hub = repo.github();
  const prs = hub.list(branch);
  let pr = existing(prs);
  if (!pr && prs.some(p => p.state !== 'OPEN' && p.headRefOid === sha)) throw new Error('This revision already has a closed PR');
  if (repo.ancestor(sha, 'origin/main')) throw new Error('Nothing to publish');
  rejectSensitiveFiles(repo.git('diff', '--name-only', '-z', 'origin/main...HEAD'));
  if (clean(repo, sha).branch !== branch) throw new Error('Branch changed before push');
  const ref = 'refs/heads/' + branch;
  const remote = repo.git('ls-remote', '--heads', 'origin', ref).split(/\s/)[0];
  if (pr && pr.headRefOid !== remote) throw new Error('Pull request head changed, check again');
  if (remote !== sha) {
    if (remote && !repo.ancestor(remote, sha)) throw new Error('Remote branch diverged');
    repo.git('push', 'origin', sha + ':' + ref);
  }
  pr = existing(hub.list(branch));
  let failure;
  if (!pr) {
    try {
      hub.create(branch, draft, title || repo.git('log', '-1', '--pretty=%s'),
        body || 'Previous work published by Agent Flow after repository checks.');
    } catch (e) { failure = e; }
    pr = existing(hub.list(branch));
  }
  if (!pr || pr.headRefOid !== sha) throw failure ?? new Error('Published revision not confirmed on GitHub');
  return { url: pr.url, sha, branch };
}

export function checkGit({ cwd, home, resume = false, reviewed, draft, autoPublish = true, repo = repository(cwd) }) {
  const state = repo.inspect();
  const { branch, files, sha } = state;
  if (files) return stop('dirty', { branch, files: files.split('\n') });
  const dir = path.join(home, 'pending');
  const pending = path.join(dir, projectSlug(repo.git('rev-parse', '--show-toplevel')) + '.json');
  const previous = fs.existsSync(pending) ? JSON.parse(fs.readFileSync(pending, 'utf8')) : null;
  if (previous && !resume) return stop('previous_pr', previous);
  if (branch === 'master') return stop('protected_branch', { branch });
  repo.git('fetch', 'origin');
  const remoteMain = repo.git('ls-remote', '--heads', 'origin', 'refs/heads/main').split(/\s/)[0];
  if (!remoteMain || remoteMain !== repo.git('rev-parse', 'origin/main')) return stop('main_unconfirmed');
  if (!repo.ancestor('main', 'origin/main')) return stop('local_main_ahead_or_diverged');
  let pr;
  if (branch !== 'main') {
    const merged = repo.ancestor(sha, 'origin/main');
    if (!merged) {
      const prs = repo.github().list(branch);
      const open = existing(prs);
      const integrated = prs.some(p => p.state === 'MERGED' && p.baseRefName === 'main'
        && p.headRefOid === sha && p.mergeCommit?.oid && repo.ancestor(p.mergeCommit.oid, 'origin/main'));
      if (open?.headRefOid === sha) pr = { branch, sha, url: open.url };
      else if (!integrated) {
        if (!open && prs.some(p => p.state === 'CLOSED' && p.headRefOid === sha)) return stop('closed_unmerged', { branch, sha });
        if (!autoPublish || reviewed !== sha) return stop('review_previous', { branch, sha, url: open?.url, autoPublish });
        pr = publishBranch(repo, state, { draft });
      }
    }
    if (pr) {
      fs.mkdirSync(dir, { recursive: true });
      writeFileAtomic(pending, JSON.stringify(pr));
    }
    if (clean(repo, sha).branch !== branch) throw new Error('Checkout changed before switch');
    repo.git('switch', 'main');
  }
  const main = repo.inspect();
  if (main.branch !== 'main' || main.files) throw new Error('Expected a clean main branch');
  repo.git('pull', '--ff-only', 'origin', 'main');
  const updated = clean(repo, repo.git('rev-parse', 'origin/main'));
  if (updated.branch !== 'main') throw new Error('Expected main after pull');
  if (pr && !resume) return stop('previous_pr', pr);
  if (fs.existsSync(pending)) fs.unlinkSync(pending);
  return { status: 'ready', canContinue: true, previousBranch: branch, branch: 'main', sha: updated.sha, pr };
}
