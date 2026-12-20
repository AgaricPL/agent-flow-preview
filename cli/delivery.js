import path from 'node:path';
import fs from 'node:fs';
import { agentflowHome } from '../server/paths.js';
import { RunStore } from '../server/runs/store.js';
import { checkDelivery } from '../server/flow/workflow.js';
import { finalizeReport, retrospective } from '../server/features/index.js';
import { checkGit, publishBranch } from './git/check.js';
import { repository, rejectSensitiveFiles } from './git/repository.js';

function checkout(repo) {
  const { branch, sha } = repo.inspect();
  if (['main','master'].includes(branch)) throw new Error('Use a feature branch');
  if (repo.git('diff', '--name-only') || repo.git('ls-files', '--others', '--exclude-standard')) {
    throw new Error('Stage only intended files and resolve unstaged or untracked changes first');
  }
  rejectSensitiveFiles(repo.git('diff', '--cached', '--name-only', '-z'));
  return { branch, sha, tree: repo.git('write-tree') };
}

function checkedTree(run, state) {
  if (state.tree !== run.verifiedTree || state.branch !== run.verifiedBranch) {
    throw new Error('Different branch or contents since verification. Verify this revision again.');
  }
}

export function delivery(command, args, { env, settings, cwd = process.cwd(), repo = repository(cwd) }) {
  const home = agentflowHome(env);
  if (command === 'git' && args[0] === 'check') {
    const [, ...options] = args;
    const i = options.indexOf('--reviewed');
    return checkGit({ cwd, home, repo, resume: options.includes('--continue'), reviewed: i < 0 ? undefined : options[i+1],
      autoPublish: settings.git.auto_publish_previous && settings.publish.enabled && !options.includes('--local'), draft: settings.publish.draft });
  }
  const [action, id, ...extra] = command === 'git' ? args : [command, ...args];
  const [project, name, invalid] = (id ?? '').split('/');
  if (!project || !name || invalid !== undefined) throw new Error('Supply the project/run_id returned by flow_start');
  const store = new RunStore(path.join(home, 'runs'));
  const run = store.get(project, name);
  if (!run || run.protocol !== 2 || path.relative(fs.realpathSync(run.projectDir), fs.realpathSync(cwd))) {
    throw new Error('Expected a v2 run in the current project root');
  }
  if (action === 'end' || action === 'report') {
    if (run.status === 'running') throw new Error('Call flow_finish first');
    return action === 'end' ? retrospective(run) : { report: finalizeReport(home, run) };
  }
  if (run.status !== 'running') throw new Error('Run ended');
  const save = patch => store.update(project, name, current => {
    if (current.status !== 'running' || current.currentStep !== run.currentStep || current.updatedAt !== run.updatedAt) {
      throw new Error('Run changed. Check flow_status before proceeding.');
    }
    Object.assign(current, patch);
  });
  const state = checkout(repo);
  if (action === 'verify' && run.currentStep === 'verify') {
    save({ verifiedBranch: state.branch, verifiedTree: state.tree, verifiedParent: state.sha });
    return { branch: state.branch, tree: state.tree };
  }
  if (!settings.publish.enabled || !run.publish) throw new Error('Publishing disabled');
  checkDelivery(home, run, false);
  checkedTree(run, state);
  if (action === 'commit' && run.currentStep === 'commit') {
    const [message] = extra;
    if (!/^[a-z]+(?:\([\w.-]+\))?!?: .+/.test(message || '')) throw new Error('Supply a conventional commit message');
    if (state.sha !== run.verifiedParent) throw new Error('HEAD changed since verification');
    if (!repo.git('diff', '--cached', '--name-only')) throw new Error('Nothing staged');
    repo.git('commit', '-m', message);
    const after = checkout(repo);
    checkedTree(run, after);
    if (repo.git('rev-parse', 'HEAD^{tree}') !== state.tree) throw new Error('Commit hooks changed the tree');
    return { sha: after.sha };
  }
  if (action !== 'publish' || run.currentStep !== 'pull_request') throw new Error('Unexpected action for ' + run.currentStep);
  if (state.tree !== repo.git('rev-parse', 'HEAD^{tree}') ||
      (state.sha !== run.verifiedParent && repo.git('rev-parse', 'HEAD^') !== run.verifiedParent)) throw new Error('Commit differs from verified revision');
  repo.git('fetch', 'origin');
  const summary = step => run.steps.findLast(s => s.id === step)?.summary || 'See project checks.';
  const criteria = run.goal.criteria.map(c => '- [x] ' + c.description).join('\n');
  const body = ['## Summary', summary('summary'), '## Changes', summary('impl'), '## Goal verification', criteria,
    '## Security review', summary('review'), '## Test plan', summary('verify'), '## Remaining issues', 'No reported blockers.'].join('\n\n');
  const pr = publishBranch(repo, state, { draft: settings.publish.draft, title: run.title, body });
  save({ pr });
  return pr;
}

// A CLI fallback for clients without MCP. The payload is JSON on stdin.
export async function flowCommand(tool, { pluginRoot, env }) {
  const { createTools } = await import('../server/mcp/tools.js');
  const tools = createTools({ pluginRoot, env });
  if (!Object.hasOwn(tools, tool)) throw new Error('Unknown flow tool');
  let json = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    json += chunk;
    if (json.length > 200000) throw new Error('Request too large');
  }
  return tools[tool](JSON.parse(json.replace(/^\uFEFF/, '')));
}
