import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function spawnMcpClient(entry, { settings } = {}) {
  const tmp = mkdtempSync(join(os.tmpdir(), 'afp-stdio-'));
  if (settings) {
    mkdirSync(join(tmp, 'home'), { recursive: true });
    writeFileSync(join(tmp, 'home', 'settings.yaml'), settings);
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, entry)],
    cwd: root,
    env: {
      PATH: process.env.PATH ?? '',
      AGENTFLOW_HOME: join(tmp, 'home'),
      CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
      AGENTFLOW_NO_OPEN: '1',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'agentflow-test', version: '0.0.0' });
  await client.connect(transport);
  client.tmp = tmp;
  return client;
}

test('stdio server lists five tools', async () => {
  const c = await spawnMcpClient('server/mcp/main.js');
  try {
    const { tools } = await c.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['flow_event', 'flow_finish', 'flow_start', 'flow_status', 'flow_step']);
    for (const t of tools) assert.ok(t.description && t.description.length > 20, t.name);
    const start = tools.find((t) => t.name === 'flow_start');
    assert.deepEqual(start.inputSchema.required.sort(), ['project_dir', 'title']);
  } finally {
    await c.close();
  }
});

test('stdio tool call returns error object for unknown run', async () => {
  const c = await spawnMcpClient('server/mcp/main.js');
  try {
    const r = await c.callTool({ name: 'flow_status', arguments: { run_id: 'x/y' } });
    const body = JSON.parse(r.content[0].text);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'unknown_run');
  } finally {
    await c.close();
  }
});

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

test('stdio flow_start starts the board and returns the first directive', async () => {
  const port = await freePort();
  const c = await spawnMcpClient('server/mcp/main.js', { settings: `version: 1\noptions:\n  port: ${port}\n` });
  try {
    const r = await c.callTool({ name: 'flow_start', arguments: { title: 'Smoke', project_dir: join(c.tmp, 'proj') } });
    const body = JSON.parse(r.content[0].text);
    assert.equal(body.ok, true, body.message);
    assert.equal(body.directive.step, 'gather');
    assert.match(body.board_url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const health = await fetch(`${body.board_url}/api/health`).then((x) => x.json());
    assert.equal(health.app, 'agentflow');
  } finally {
    await c.close();
  }
});
