import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, cp, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifests } from '../../scripts/build-manifests.js';

const realRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function makeTmpRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), 'afp-'));
  await mkdir(path.join(dir, 'scripts'));
  await mkdir(path.join(dir, '.claude-plugin'));
  await cp(path.join(realRoot, 'scripts/mcp-source.json'), path.join(dir, 'scripts/mcp-source.json'));
  await cp(path.join(realRoot, '.claude-plugin/plugin.json'), path.join(dir, '.claude-plugin/plugin.json'));
  return dir;
}

const read = (root, name) => readFile(path.join(root, name), 'utf8');
const exists = (p) => access(p).then(() => true, () => false);

test('Cursor mcp.json and the Claude plugin manifest get the server from one source', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  const cursor = JSON.parse(await read(tmpRepo, 'mcp.json')).mcpServers.agentflow;
  const claude = JSON.parse(await read(tmpRepo, '.claude-plugin/plugin.json')).mcpServers.agentflow;
  for (const s of [cursor, claude]) {
    assert.equal(s.type, 'stdio');
    assert.equal(s.command, 'node');
  }
  assert.match(cursor.args[0], /^\$\{CURSOR_PLUGIN_ROOT\}\/dist\/server\/main\.js$/);
  assert.match(claude.args[0], /^\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/server\/main\.js$/);
});

test('the generator keeps the other fields of the Claude plugin manifest', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  const before = JSON.parse(await read(realRoot, '.claude-plugin/plugin.json'));
  const after = JSON.parse(await read(tmpRepo, '.claude-plugin/plugin.json'));
  const pkg = JSON.parse(await read(realRoot, 'package.json'));
  const withoutServers = ({ mcpServers, ...rest }) => rest;
  assert.deepEqual(withoutServers(after), withoutServers(before));
  assert.equal(after.name, 'agent-flow-preview');
  assert.equal(after.version, pkg.version);
});

// A root .mcp.json is also Claude Code's project MCP config. Anyone who starts Claude Code
// inside a clone of this repo would get a second "agentflow" server with an unset
// ${CLAUDE_PLUGIN_ROOT}, which fails to connect.
test('no root .mcp.json is generated or committed', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  assert.equal(await exists(path.join(tmpRepo, '.mcp.json')), false);
  assert.equal(await exists(path.join(realRoot, '.mcp.json')), false);
});

test('only mcp.json carries the $schema', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  const a = JSON.parse(await read(tmpRepo, 'mcp.json'));
  const b = JSON.parse(await read(tmpRepo, '.claude-plugin/plugin.json'));
  assert.equal(a.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.equal('$schema' in b, false);
});

test('committed manifests match the generator output', async () => {
  const tmpRepo = await makeTmpRepo();
  await buildManifests(tmpRepo);
  for (const f of ['mcp.json', '.claude-plugin/plugin.json']) {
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
