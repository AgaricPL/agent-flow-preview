import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { updatePlugin } from '../../cli/update.js';
import { resolveSource, writeSourcePointer } from '../../cli/source.js';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'af-update-')); }

function checkout() {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, '.git'));
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"agent-flow-preview","version":"0.2.0"}\n');
  return repo;
}

test('update refuses a dirty checkout and does not pull or sync', async () => {
  const lines = [];
  const code = await updatePlugin({
    env: { AGENTFLOW_HOME: tmp(), CURSOR_CONFIG_DIR: tmp() },
    pluginRoot: checkout(),
    io: { log: (s) => lines.push(s) },
    dirty: async () => true,
    pull: async () => { throw new Error('should not pull'); },
    sync: () => { throw new Error('should not sync'); },
  });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /uncommitted changes/);
});

test('update pulls a clean checkout, syncs the cursor plugin and records the source', async () => {
  const repo = checkout();
  const cursor = tmp();
  const home = tmp();
  let synced = null;
  const lines = [];
  const code = await updatePlugin({
    env: { AGENTFLOW_HOME: home, CURSOR_CONFIG_DIR: cursor },
    pluginRoot: repo,
    io: { log: (s) => lines.push(s) },
    dirty: async () => false,
    pull: async () => ({ code: 0, out: 'Already up to date.\n' }),
    sync: (opts) => { synced = opts; },
  });
  assert.equal(code, 0);
  assert.equal(synced.repoRoot, repo);
  assert.equal(synced.dest, path.join(cursor, 'plugins', 'local', 'agent-flow-preview'));
  const src = JSON.parse(fs.readFileSync(path.join(home, 'source.json'), 'utf8'));
  assert.equal(src.repo, repo);
  assert.equal(src.version, '0.2.0');
  assert.match(lines.join('\n'), /Reload the Cursor window/);
});

test('update reports a failed pull and does not sync', async () => {
  let synced = false;
  const code = await updatePlugin({
    env: { AGENTFLOW_HOME: tmp(), CURSOR_CONFIG_DIR: tmp() },
    pluginRoot: checkout(),
    io: { log: () => {} },
    dirty: async () => false,
    pull: async () => ({ code: 1, out: 'Not possible to fast-forward' }),
    sync: () => { synced = true; },
  });
  assert.equal(code, 1);
  assert.equal(synced, false);
});

test('resolveSource uses source.json when the plugin copy has no git dir', () => {
  const repo = checkout();
  const home = tmp();
  writeSourcePointer({ repoRoot: repo, home });
  const copy = tmp();
  fs.writeFileSync(path.join(copy, 'package.json'), '{}\n');
  assert.equal(resolveSource(copy, { AGENTFLOW_HOME: home }), repo);
  assert.equal(resolveSource(tmp(), { AGENTFLOW_HOME: tmp() }), null);
});
