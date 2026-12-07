import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifests } from '../../scripts/build-manifests.js';

const realRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function makeTmpRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), 'afp-'));
  await mkdir(path.join(dir, 'scripts'));
  await cp(path.join(realRoot, 'scripts/mcp-source.json'), path.join(dir, 'scripts/mcp-source.json'));
  return dir;
}

const read = (root, name) => readFile(path.join(root, name), 'utf8');

test('mcp.json and .mcp.json are generated from one source', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  const a = JSON.parse(await read(tmpRepo, 'mcp.json'));
  const b = JSON.parse(await read(tmpRepo, '.mcp.json'));
  assert.equal(a.mcpServers.agentflow.type, 'stdio');
  assert.equal(a.mcpServers.agentflow.command, 'node');
  assert.match(a.mcpServers.agentflow.args[0], /^\$\{CURSOR_PLUGIN_ROOT\}\/dist\/server\/main\.js$/);
  assert.match(b.mcpServers.agentflow.args[0], /^\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/server\/main\.js$/);
  assert.notEqual(a.mcpServers.agentflow.args[0], b.mcpServers.agentflow.args[0]);
});

test('only mcp.json carries the $schema', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  const a = JSON.parse(await read(tmpRepo, 'mcp.json'));
  const b = JSON.parse(await read(tmpRepo, '.mcp.json'));
  assert.equal(a.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.equal('$schema' in b, false);
});

test('committed manifests match the generator output', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  for (const f of ['mcp.json', '.mcp.json']) {
    assert.equal(await read(realRoot, f), await read(tmpRepo, f));
  }
});

test('cursor plugin manifest points at mcp.json and matches the package version', async () => {
  const plugin = JSON.parse(await read(realRoot, '.cursor-plugin/plugin.json'));
  const pkg = JSON.parse(await read(realRoot, 'package.json'));
  assert.equal(plugin.name, 'agent-flow-preview');
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.skills, './skills/');
  assert.equal(plugin.mcpServers, 'mcp.json');
});
