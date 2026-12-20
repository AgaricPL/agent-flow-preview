import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { redact } from '../../server/redact.js';

export function repository(cwd) {
  const options = { cwd, windowsHide: true, timeout: 90000, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } };
  function call(exe, args) {
    try { return execFileSync(exe, args, options).trimEnd(); }
    catch (e) {
      const msg = (e.stderr || e.code || 'failed').toString().replace(/https?:\/\/\S+@/g, 'https://***@');
      throw new Error(redact(exe + ' ' + args[0] + ': ' + msg.trim().slice(0, 400)));
    }
  }
  const git = (...args) => call('git', args);
  function ancestor(base, tip) {
    const { status } = spawnSync('git', ['merge-base', '--is-ancestor', base, tip], options);
    if (status !== 0 && status !== 1) throw new Error('Cannot compare commits');
    return status === 0;
  }
  function inspect() {
    const branch = git('symbolic-ref', '--short', 'HEAD');
    const gitDir = git('rev-parse', '--absolute-git-dir');
    if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']
      .some((name) => fs.existsSync(path.join(gitDir, name)))) throw new Error('Finish the current Git operation first');
    const files = git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none');
    if (path.relative(fs.realpathSync(cwd), fs.realpathSync(git('rev-parse', '--show-toplevel')))) {
      throw new Error('Run from the root of the intended project');
    }
    return { branch, sha: git('rev-parse', 'HEAD'), files };
  }
  function github() {
    const url = git('remote', 'get-url', 'origin');
    const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i.exec(url);
    if (!match || git('remote', 'get-url', '--push', '--all', 'origin') !== url) throw new Error('Expected one matching GitHub origin and push URL');
    const slug = match[1];
    const gh = (...args) => call('gh', [...args, '--repo', slug]);
    const list = (branch) => JSON.parse(gh('pr', 'list', '--state', 'all', '--head', branch, '--limit', '100',
      '--json', 'state,baseRefName,headRefOid,isCrossRepository,url,mergeCommit')).filter(p => !p.isCrossRepository);
    return { list, create(branch, draft, title, body) {
      return gh('pr', 'create', '--head', branch, '--base', 'main', '--title', title, '--body', body, ...(draft ? ['--draft'] : []));
    } };
  }
  return { git, ancestor, inspect, github };
}

export function rejectSensitiveFiles(names) {
  const risky = names.split('\0').find(name => /(^|\/)(\.env(?!\.example$)(\.|$)|id_(rsa|ed25519)$|credentials\.json$)|\.(key|pem|pfx|p12)$/i.test(name));
  if (risky) throw new Error('Review sensitive file before publication: ' + risky);
}
