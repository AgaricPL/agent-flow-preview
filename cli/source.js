import fs from 'node:fs';
import path from 'node:path';
import { agentflowHome, toolDirs } from '../server/paths.js';

export function readSourceRepo(env = process.env) {
  try {
    const file = path.join(agentflowHome(env), 'source.json');
    const repo = JSON.parse(fs.readFileSync(file, 'utf8')).repo;
    return typeof repo === 'string' && repo ? repo : null;
  } catch {
    return null;
  }
}

export function resolveSource(pluginRoot, env = process.env, exists = fs.existsSync) {
  const git = (dir) => Boolean(dir) && exists(path.join(dir, '.git'));
  if (git(pluginRoot)) return pluginRoot;
  const recorded = readSourceRepo(env);
  if (git(recorded)) return recorded;
  return null;
}

export function writeSourcePointer({ repoRoot, env = process.env, home = agentflowHome(env) }) {
  fs.mkdirSync(home, { recursive: true });
  let version = null;
  try {
    version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version ?? null;
  } catch { /* the pointer is still useful without a version */ }
  const file = path.join(home, 'source.json');
  fs.writeFileSync(file, `${JSON.stringify({ repo: repoRoot, version, syncedAt: new Date().toISOString() })}\n`);
  return file;
}

export function cursorPluginDest(env = process.env) {
  return path.join(toolDirs(env).cursor, 'plugins', 'local', 'agent-flow-preview');
}
