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
  '.mcp.json',
  '.claude-plugin',
  '.cursor-plugin',
  'skills',
  'defaults',
  'schemas',
  'dist',
];

export function syncCursorLocal({ repoRoot, dest }) {
  fs.rmSync(dest, { recursive: true, force: true });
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const base = process.env.CURSOR_CONFIG_DIR || path.join(os.homedir(), '.cursor');
  const dest = path.join(base, 'plugins', 'local', 'agent-flow-preview');
  const result = syncCursorLocal({ repoRoot, dest });
  writeSourcePointer({ repoRoot });
  console.log(result.dest);
}
