import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { integrations } from '../../cli/integrations.js';
import { cursorPluginDest } from '../../cli/source.js';

const name = 'agent-flow-preview';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afp hosts '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = {
    HOME: dir, USERPROFILE: dir, CODEX_HOME: path.join(dir, '.codex'),
    AGENTFLOW_HOME: path.join(dir, 'state'), CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    CURSOR_CONFIG_DIR: path.join(dir, '.cursor'),
  };
  const pluginRoot = path.join(dir, 'checkout');
  const write = (p, value) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, value);
  };
  const pkg = JSON.stringify({ name, version: '2.0.0' });
  write(path.join(pluginRoot, 'package.json'), pkg);
  write(path.join(pluginRoot, '.cursor-plugin', 'plugin.json'), pkg);
  write(path.join(pluginRoot, 'skills', name, 'SKILL.md'), 'skill');
  write(path.join(pluginRoot, 'mcp.json'), '{}');
  write(path.join(pluginRoot, 'dist', 'server', 'main.js'), 'server');
  const state = { plugins: [], markets: [], servers: [], commands: [], logs: [] };
  const run = (tool, args) => {
    state.commands.push([tool, ...args]);
    const cmd = tool + ' ' + args.join(' ');
    if (cmd === 'codex mcp list --json') return JSON.stringify(state.servers);
    if (cmd === 'claude plugin list --json') return JSON.stringify(state.plugins);
    if (cmd === 'claude plugin marketplace list --json') return JSON.stringify(state.markets);
    if (cmd.startsWith('codex mcp add agentflow -- node ')) {
      state.servers.push({ name: 'agentflow', enabled: true, transport: { type: 'stdio', command: 'node', args: [args.at(-1)] } });
    } else if (cmd.startsWith('claude plugin marketplace add ')) {
      state.markets.push({ name, source: 'directory', path: args.at(-1) });
    } else if (cmd === 'claude plugin install ' + name + '@' + name) {
      state.plugins.push({ id: args.at(-1), scope: 'user', enabled: true, version: '2.0.0' });
    } else if (cmd === 'claude plugin update ' + name + '@' + name) {
      state.plugins[0].version = '2.0.0';
    } else throw new Error('unexpected command ' + cmd);
    return '';
  };
  const call = (action, args = [], overrides = {}) => integrations(action, args, {
    pluginRoot, env, run, io: { log: (msg) => state.logs.push(msg) }, ...overrides,
  });
  return { env, state, call, pluginRoot, write, skill: path.join(dir, '.agents', 'skills', name) };
}

test('six clients use three shared integrations, including on repeated installation', async (t) => {
  const { call, state, skill, pluginRoot, env } = fixture(t);
  assert.equal(await call('install', ['all']), 0, state.logs.join('\n'));
  for (const host of ['codex-desktop', 'codex-cli', 'claude-code', 'claude-desktop', 'cursor-cli', 'cursor-ide']) {
    assert.equal(await call('install', [host]), 0, state.logs.join('\n'));
  }
  assert.equal(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), 'skill');
  assert.equal(state.servers.length, 1);
  assert.deepEqual(state.servers[0].transport.args, [path.join(pluginRoot, 'dist', 'server', 'main.js')]);
  assert.equal(state.plugins.length, 1);
  assert.equal(state.markets.length, 1);
  assert.equal(fs.readFileSync(path.join(cursorPluginDest(env), 'skills', name, 'SKILL.md'), 'utf8'), 'skill');
  assert.equal(fs.existsSync(path.join(env.CURSOR_CONFIG_DIR, 'skills')), false);
});

test('install detects clients, update pulls only once and refreshes the selected host', async (t) => {
  const { env, call, state } = fixture(t);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
  assert.equal(await call('install'), 0);
  assert.equal(state.servers.length, 0);
  assert.equal(fs.existsSync(env.CURSOR_CONFIG_DIR), false);
  state.plugins[0].version = '1.0.0';
  let pulls = 0;
  const update = async ({ refreshCursor }) => {
    assert.equal(refreshCursor, false);
    pulls++;
    return 0;
  };
  assert.equal(await call('update', ['claude'], { update }), 0);
  assert.equal(state.plugins[0].version, '2.0.0');
  assert.equal(pulls, 1);
  assert.equal(await call('update', ['cursor'], { update: async () => 1 }), 1);
  assert.equal(fs.existsSync(env.CURSOR_CONFIG_DIR), false);
  assert.equal(await call('update', ['typo'], { update }), 1);
  assert.equal(pulls, 1);
});

test('unrelated skills, MCP entries, plugins and settings are preserved', async (t) => {
  const { env, call, state, skill, write } = fixture(t);
  state.servers = [{ name: 'agentflow', enabled: true, transport: { type: 'http', url: 'secret' } }];
  assert.equal(await call('install', ['codex']), 1);
  assert.equal(state.servers.length, 1);
  assert.equal(fs.existsSync(skill), false);
  assert.doesNotMatch(state.logs.join('\n'), /secret/);
  write(path.join(skill, 'SKILL.md'), 'local');
  state.servers = [];
  assert.equal(await call('install', ['codex']), 1);
  assert.equal(state.servers.length, 0);
  assert.equal(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), 'local');
  state.markets = [{ name, source: 'github', repo: 'another/market' }];
  assert.equal(await call('install', ['claude']), 1);
  assert.equal(state.plugins.length, 0);
  const settings = path.join(cursorPluginDest(env), 'settings.json');
  write(settings, 'keep');
  assert.equal(await call('install', ['cursor']), 1);
  assert.equal(fs.readFileSync(settings, 'utf8'), 'keep');
});

test('update without a target only refreshes existing integrations', async (t) => {
  const { call, env, state } = fixture(t);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
  fs.mkdirSync(env.CODEX_HOME);
  fs.mkdirSync(env.CURSOR_CONFIG_DIR);
  assert.equal(await call('update', [], { update: async () => 0 }), 0);
  assert.equal(state.servers.length, 0);
  assert.equal(state.plugins.length, 0);
  assert.equal(fs.existsSync(cursorPluginDest(env)), false);
});

test('a managed Codex copy refreshes only if its files are unchanged', async (t) => {
  const { call, skill, pluginRoot, write } = fixture(t);
  t.mock.method(fs, 'symlinkSync', () => { throw Object.assign(new Error('no links'), { code: 'EPERM' }); });
  const file = path.join(skill, 'SKILL.md');
  assert.equal(await call('install', ['codex']), 0);
  write(path.join(pluginRoot, 'skills', name, 'SKILL.md'), 'new release');
  assert.equal(await call('install', ['codex']), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), 'new release');
  write(file, 'my edits');
  assert.equal(await call('install', ['codex']), 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my edits');
});

test('Cursor cannot replace its own source directory during local reinstall', async (t) => {
  const { call, env } = fixture(t);
  assert.equal(await call('install', ['cursor']), 0);
  const pluginRoot = cursorPluginDest(env);
  assert.equal(await call('install', ['cursor'], { pluginRoot }), 1);
  assert.equal(fs.readFileSync(path.join(pluginRoot, 'skills', name, 'SKILL.md'), 'utf8'), 'skill');
});

test('missing CLI and unparseable inventory do not write user configuration', async (t) => {
  const { call, skill, state } = fixture(t);
  assert.equal(await call('install', ['codex'], { run: undefined }), 1);
  assert.match(state.logs.join('\n'), /manual setup/);
  assert.equal(await call('install', ['codex'], { run: () => 'secret' }), 1);
  assert.equal(fs.existsSync(skill), false);
  assert.doesNotMatch(state.logs.join('\n'), /secret/);
});

test('version and doctor report installed releases with no writes', async (t) => {
  const { call, env, state } = fixture(t);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
  state.plugins = [{ id: name + '@' + name, enabled: true, scope: 'user', version: '1.2.3' }];
  for (const cmd of ['doctor', 'version']) {
    assert.equal(await call(cmd), 0);
    assert.match(state.logs.join('\n'), /Claude Code CLI .*1\.2\.3/);
    assert.match(state.logs.join('\n'), /Agent Flow Preview 2\.0\.0/);
  }
  assert.ok(state.commands.every((argv) => argv.at(-1) === '--json'));
  assert.equal(fs.existsSync(env.AGENTFLOW_HOME), false);
});

test('bundled CLI never runs the standalone Cursor sync entrypoint on version', (t) => {
  const { env } = fixture(t);
  const entry = fileURLToPath(new URL('../../dist/cli/agentflow.js', import.meta.url));
  const result = spawnSync(process.execPath, [entry, 'version'], {
    env, cwd: env.HOME, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(fs.existsSync(env.CURSOR_CONFIG_DIR), false);
  assert.equal(fs.existsSync(env.AGENTFLOW_HOME), false);
});
