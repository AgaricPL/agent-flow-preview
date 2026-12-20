import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

async function spawnMcpClient(entry, { settings, base = root } = {}) {
  const tmp = mkdtempSync(join(os.tmpdir(), 'afp-stdio-'));
  if (settings) {
    mkdirSync(join(tmp, 'home'), { recursive: true });
    writeFileSync(join(tmp, 'home', 'settings.yaml'), settings);
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(base, entry)],
    cwd: base,
    env: {
      ...process.env,
      AGENTFLOW_HOME: join(tmp, 'home'),
      CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
      CURSOR_CONFIG_DIR: join(tmp, 'cursor'),
      AGENTFLOW_NO_OPEN: '1',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'agentflow-test', version: '0.0.0' });
  await client.connect(transport);
  client.tmp = tmp;
  return client;
}

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

// A copy of the plugin as a marketplace install sees it: committed files only, no node_modules.
function cleanCopy() {
  const dir = mkdtempSync(join(os.tmpdir(), 'afp-clean-'));
  for (const p of ['dist', 'skills', 'defaults', 'schemas', 'package.json']) cpSync(join(root, p), join(dir, p), { recursive: true });
  assert.equal(existsSync(join(dir, 'node_modules')), false);
  return dir;
}

const variants = [
  ['source', 'server/mcp/main.js', () => root],
  ['bundle', 'dist/server/main.js', () => root],
  ['bundle without node_modules', 'dist/server/main.js', cleanCopy],
];

for (const [label, entry, makeBase] of variants) {
  const base = makeBase();
  test(`${label}: stdio server lists seven tools`, async () => {
    const c = await spawnMcpClient(entry, { base });
    try {
      const { tools } = await c.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), ['flow_event', 'flow_evidence', 'flow_finish', 'flow_goal', 'flow_start', 'flow_status', 'flow_step']);
      for (const t of tools) assert.ok(t.description && t.description.length > 20, t.name);
      const start = tools.find((t) => t.name === 'flow_start');
      assert.deepEqual(start.inputSchema.required.sort(), ['project_dir', 'title']);
    } finally {
      await c.close();
    }
  });

  test(`${label}: stdio tool call returns error object for unknown run`, async () => {
    const c = await spawnMcpClient(entry, { base });
    try {
      const r = await c.callTool({ name: 'flow_status', arguments: { run_id: 'x/y' } });
      const body = JSON.parse(r.content[0].text);
      assert.equal(body.ok, false);
      assert.equal(body.error, 'unknown_run');
    } finally {
      await c.close();
    }
  });

  test(`${label}: stdio flow_start starts the board and returns the first directive`, async () => {
    const port = await freePort();
    const c = await spawnMcpClient(entry, { base, settings: `version: 1\noptions:\n  port: ${port}\n` });
    try {
      const r = await c.callTool({ name: 'flow_start', arguments: { title: 'Smoke', project_dir: join(c.tmp, 'proj') } });
      const body = JSON.parse(r.content[0].text);
      assert.equal(body.ok, true, body.message);
      assert.equal(body.directive.step, 'git_check');
      assert.match(body.board_url, /^http:\/\/127\.0\.0\.1:\d+$/);
      const health = await fetch(`${body.board_url}/api/health`).then((x) => x.json());
      assert.equal(health.app, 'agentflow');
      assert.equal(health.version, pkgVersion);
      const page = await fetch(`${body.board_url}/`).then((x) => x.text());
      assert.doesNotMatch(page, /board not built/);
    } finally {
      try {
        const state = JSON.parse(readFileSync(join(c.tmp, 'home', 'server.json'), 'utf8'));
        process.kill(state.pid);
      } catch { /* the board already exited */ }
      await c.close();
    }
  });
}
