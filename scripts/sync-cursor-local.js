import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeSourcePointer } from '../cli/source.js';

export const COPY_PATHS = [
  'package.json',
  'LICENSE',
  'NOTICE',
  'README.md',
  'plugin.json',
  'mcp.json',
  '.claude-plugin',
  '.cursor-plugin',
  'skills',
  'defaults',
  'schemas',
  'dist',
];

export function syncCursorLocal({ repoRoot, dest }) {
  if (fs.existsSync(dest) && !path.relative(fs.realpathSync(repoRoot), fs.realpathSync(dest))) {
    throw new Error('Run the Cursor sync from the source checkout, outside the installed plugin.');
  }
  if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to replace a linked plugin directory: ${dest}`);
  }
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    const manifest = path.join(dest, '.cursor-plugin', 'plugin.json');
    if (!fs.existsSync(manifest) || JSON.parse(fs.readFileSync(manifest, 'utf8')).name !== 'agent-flow-preview') {
      throw new Error(`Refusing to replace an unknown plugin: ${dest}`);
    }
    if (fs.readdirSync(dest).some((name) => !COPY_PATHS.includes(name))) {
      throw new Error(`Unexpected files in ${dest}. Move them out before updating.`);
    }
    fs.rmSync(dest, { recursive: true });
  }
  fs.mkdirSync(dest, { recursive: true });
  const copied = [];
  for (const rel of COPY_PATHS) {
    const from = path.join(repoRoot, rel);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(dest, rel), { recursive: true });
    copied.push(rel);
  }
  return { dest, copied };
}

// import.meta.url is the CLI entrypoint after bundling. Only the standalone script may sync directly.
if (path.basename(process.argv[1] || '') === 'sync-cursor-local.js' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const base = process.env.CURSOR_CONFIG_DIR || path.join(os.homedir(), '.cursor');
  const dest = path.join(base, 'plugins', 'local', 'agent-flow-preview');
  const result = syncCursorLocal({ repoRoot, dest });
  writeSourcePointer({ repoRoot });
  console.log(result.dest);
}
