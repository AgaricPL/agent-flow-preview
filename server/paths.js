import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = 'agent-flow-preview';

// The plugin root is the nearest ancestor of the given module whose package.json
// names this package. Works for the sources (server/mcp, cli) and for the
// bundles in dist/server and dist/cli. Falls back to two levels up.
export function findPluginRoot(moduleUrl) {
  const start = path.dirname(fileURLToPath(moduleUrl));
  for (let dir = start; ; dir = path.dirname(dir)) {
    try {
      if (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === PACKAGE_NAME) return dir;
    } catch { /* keep walking */ }
    if (path.dirname(dir) === dir) break;
  }
  return path.resolve(start, '..', '..');
}

export function agentflowHome(env = process.env) {
  return env.AGENTFLOW_HOME || path.join(os.homedir(), '.agentflow');
}

export function sharedProjectRoot(dir) {
  try {
    const marker = path.join(dir, '.git');
    if (fs.statSync(marker).isFile()) {
      const location = fs.readFileSync(marker, 'utf8').trim().match(/^gitdir: (.+)$/)?.[1];
      if (location) {
        const common = path.resolve(dir, location, '../..');
        if (path.basename(common) === '.git' && fs.existsSync(path.join(common, 'HEAD'))) return path.dirname(common);
      }
    }
  } catch { /* detached project */ }
  return dir;
}

export function toolDirs(env = process.env) {
  const home = os.homedir();
  return {
    'claude-code': env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    cursor: env.CURSOR_CONFIG_DIR || path.join(home, '.cursor'),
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
