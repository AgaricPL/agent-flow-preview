import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncCursorLocal } from '../scripts/sync-cursor-local.js';
import { cursorPluginDest, resolveSource, writeSourcePointer } from './source.js';

function runGit(repo, args) {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd: repo, windowsHide: true });
    let out = '';
    const take = (d) => { out += d; };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (e) => resolve({ code: 1, out: e.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

export function gitDirty(repo) {
  return runGit(repo, ['status', '--porcelain']).then((r) => r.code !== 0 || r.out.trim().length > 0);
}

export function gitPull(repo) {
  return runGit(repo, ['pull', '--ff-only']);
}

export async function updatePlugin({
  env = process.env,
  pluginRoot,
  io,
  dirty = gitDirty,
  pull = gitPull,
  sync = syncCursorLocal,
  refreshCursor = true,
  exists = fs.existsSync,
} = {}) {
  const source = resolveSource(pluginRoot, env, exists);
  if (!source) {
    io.log('agentflow: no git checkout found. Run agentflow install from the clone.');
    return 1;
  }
  if (await dirty(source)) {
    io.log(`agentflow: ${source} has uncommitted changes. Commit or stash them, then run agentflow update again.`);
    return 1;
  }
  const pulled = await pull(source);
  if (!pulled || pulled.code !== 0) {
    io.log((pulled?.out || '').trim() || 'agentflow: git pull --ff-only failed');
    return 1;
  }
  if (!refreshCursor) return 0;
  const dest = cursorPluginDest(env);
  sync({ repoRoot: source, dest });
  writeSourcePointer({ repoRoot: source, env });
  io.log(`Updated ${dest}`);
  io.log('Reload the Cursor window so the MCP server and the skill load the new files.');
  io.log('Claude Code uses the marketplace: /plugin marketplace update');
  return 0;
}
