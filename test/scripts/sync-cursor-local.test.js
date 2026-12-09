import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { syncCursorLocal } from '../../scripts/sync-cursor-local.js';

test('copies the allowlist and skips node_modules and .git', async () => {
  const repo = await mkdtemp(path.join(tmpdir(), 'afp-src-'));
  const dest = await mkdtemp(path.join(tmpdir(), 'afp-dest-'));
  await writeFile(path.join(repo, 'package.json'), '{}\n');
  await mkdir(path.join(repo, 'skills', 'agent-flow-preview'), { recursive: true });
  await writeFile(path.join(repo, 'skills', 'agent-flow-preview', 'SKILL.md'), 'x');
  await mkdir(path.join(repo, 'node_modules', 'left-pad'), { recursive: true });
  await writeFile(path.join(repo, 'node_modules', 'left-pad', 'index.js'), 'nope');
  await mkdir(path.join(repo, '.git'));
  await writeFile(path.join(repo, '.git', 'config'), 'nope');
  const r = await syncCursorLocal({ repoRoot: repo, dest });
  assert.equal(await readFile(path.join(dest, 'skills', 'agent-flow-preview', 'SKILL.md'), 'utf8'), 'x');
  assert.equal(existsSync(path.join(dest, 'node_modules')), false);
  assert.equal(existsSync(path.join(dest, '.git')), false);
  assert.ok(r.copied.includes('skills'));
});
