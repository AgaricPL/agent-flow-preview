import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export function agentflowHome(env = process.env) {
  return env.AGENTFLOW_HOME || path.join(os.homedir(), '.agentflow');
}

export function toolDirs(env = process.env) {
  const home = os.homedir();
  return {
    'claude-code': env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    cursor: path.join(home, '.cursor'),
  };
}

// Rule: a path is "Windows-style" when it starts with a drive letter or a UNC prefix.
// Windows-style paths (and everything on win32) are lowercased before hashing;
// other paths are resolved with path.resolve and hashed case-sensitively.
const WIN_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

export function projectSlug(projectDir) {
  const winStyle = WIN_PATH.test(projectDir);
  let resolved = winStyle ? projectDir : path.resolve(projectDir);
  if (winStyle && process.platform === 'win32') resolved = path.resolve(projectDir);
  if (winStyle || process.platform === 'win32') resolved = resolved.toLowerCase();
  const parts = resolved.split(/[\\/]+/).filter(Boolean);
  const base = (parts[parts.length - 1] || 'root').toLowerCase().replace(/[^a-z0-9]/g, '-');
  const hash = crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}
