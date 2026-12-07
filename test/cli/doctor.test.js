import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctor, main } from '../../cli/agentflow.js';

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
  const r = await doctor({ env: { CLAUDE_CONFIG_DIR: claude, AGENTFLOW_HOME: tmp() }, pluginRoot, fix: true, basePort: 18787 });
  assert.ok(r.agents.written.length > 0);
  assert.ok(fs.existsSync(path.join(claude, 'agents', 'agentflow-high.md')));
});

test('main with unknown command prints usage and returns 1', async () => {
  const lines = [];
  const code = await main(['bogus'], {}, { log: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /Usage/);
});
