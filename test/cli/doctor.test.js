import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { doctor, main, basePortOf, formatDoctor } from '../../cli/agentflow.js';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'af-doctor-')); }

test('doctor reports CLAUDE_CONFIG_DIR path, existence and agents dir', async () => {
  const claude = tmp();
  fs.mkdirSync(path.join(claude, 'agents'));
  const home = tmp();
  const r = await doctor({ env: { CLAUDE_CONFIG_DIR: claude, AGENTFLOW_HOME: home }, pluginRoot, basePort: 18787 });
  assert.equal(r.node, process.version);
  assert.equal(r.agentflowHome, home);
  assert.equal(r.toolDirs['claude-code'].path, claude);
  assert.equal(r.toolDirs['claude-code'].exists, true);
  assert.equal(r.toolDirs['claude-code'].agentsDir, path.join(claude, 'agents'));
  assert.equal(r.toolDirs['claude-code'].agentsDirExists, true);
  assert.equal(typeof r.toolDirs.cursor.exists, 'boolean');
  assert.deepEqual(r.board, { url: null });
  assert.ok(Array.isArray(r.configWarnings));
  assert.equal(r.agents, undefined);
});

test('doctor never reads inside the tool dir except agents/ existence', async () => {
  const claude = tmp();
  fs.writeFileSync(path.join(claude, '.credentials.json'), 'SECRET');
  const orig = { readdirSync: fs.readdirSync, readFileSync: fs.readFileSync };
  const touched = [];
  fs.readdirSync = (p, ...a) => { touched.push(String(p)); return orig.readdirSync(p, ...a); };
  fs.readFileSync = (p, ...a) => { touched.push(String(p)); return orig.readFileSync(p, ...a); };
  try {
    await doctor({ env: { CLAUDE_CONFIG_DIR: claude, AGENTFLOW_HOME: tmp() }, pluginRoot, basePort: 18787 });
  } finally { Object.assign(fs, orig); }
  assert.deepEqual(touched.filter((p) => p.startsWith(claude)), []);
});

test('doctor --fix generates claude-code agents', async () => {
  const claude = tmp();
  const r = await doctor({ env: { CLAUDE_CONFIG_DIR: claude, CURSOR_CONFIG_DIR: tmp(), AGENTFLOW_HOME: tmp() }, pluginRoot, fix: true, basePort: 18787 });
  assert.ok(r.agents['claude-code'].written.length > 0);
  assert.ok(fs.existsSync(path.join(claude, 'agents', 'agentflow-high.md')));
});

test('doctor --fix writes cursor models only into the cursor agents dir', async () => {
  const claude = tmp();
  const cursor = tmp();
  const home = tmp();
  fs.writeFileSync(path.join(home, 'settings.yaml'), 'version: 1\ntools:\n  cursor:\n    models: { high: composer-high, mid: composer-mid, low: composer-low }\n    effort: { high: high }\n');
  const r = await doctor({
    env: { CLAUDE_CONFIG_DIR: claude, CURSOR_CONFIG_DIR: cursor, AGENTFLOW_HOME: home },
    pluginRoot, fix: true, basePort: 18787,
  });
  assert.match(fs.readFileSync(path.join(claude, 'agents', 'agentflow-high.md'), 'utf8'), /^model: opus$/m);
  assert.match(fs.readFileSync(path.join(claude, 'agents', 'agentflow-high.md'), 'utf8'), /^effort: high$/m);
  assert.match(fs.readFileSync(path.join(cursor, 'agents', 'agentflow-high.md'), 'utf8'), /^model: composer-high\[effort=high\]$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(cursor, 'agents', 'agentflow-high.md'), 'utf8'), /^effort:/m);
  assert.match(formatDoctor(r), /agents cursor  written 3/);
});

test('main with unknown command prints usage and returns 1', async () => {
  const lines = [];
  const code = await main(['bogus'], {}, { log: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /Usage/);
});

test('basePortOf falls back to 8787 when options.port is missing or invalid', () => {
  assert.equal(basePortOf(undefined), 8787);
  assert.equal(basePortOf({}), 8787);
  assert.equal(basePortOf({ options: {} }), 8787);
  assert.equal(basePortOf({ options: { port: 'abc' } }), 8787);
  assert.equal(basePortOf({ options: { port: 9100 } }), 9100);
});

test('bundled CLI runs doctor from a copy without node_modules', () => {
  const dir = tmp();
  for (const p of ['dist', 'skills', 'defaults', 'schemas', 'package.json']) {
    fs.cpSync(path.join(pluginRoot, p), path.join(dir, p), { recursive: true });
  }
  const r = spawnSync(process.execPath, [path.join(dir, 'dist', 'cli', 'agentflow.js'), 'doctor'], {
    cwd: dir,
    env: { PATH: process.env.PATH ?? '', CLAUDE_CONFIG_DIR: tmp(), AGENTFLOW_HOME: tmp(), AGENTFLOW_NO_OPEN: '1' },
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /agentflow home/);
  assert.match(r.stdout, /config warnings\s+none/);
});
