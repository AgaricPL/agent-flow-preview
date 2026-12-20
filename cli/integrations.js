import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileAtomic } from '../server/atomic.js';
import { toolDirs } from '../server/paths.js';
import { syncCursorLocal } from '../scripts/sync-cursor-local.js';
import { cursorPluginDest, resolveSource, writeSourcePointer } from './source.js';
import { updatePlugin } from './update.js';

const NAME = 'agent-flow-preview';
const PLUGIN = NAME + '@' + NAME;
const HOSTS = {
  codex: ['codex-cli', 'codex-desktop'],
  claude: ['claude-code', 'claude-desktop'],
  cursor: ['cursor-ide', 'cursor-cli'],
};

const exists = (p) => Boolean(fs.lstatSync(p, { throwIfNoEntry: false }));
const same = (a, b) => a && b && fs.existsSync(a) && fs.existsSync(b) &&
  path.relative(fs.realpathSync(a), fs.realpathSync(b)) === '';
const version = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;

// Do not invoke .cmd shims through a shell. npm's Windows Codex shim runs this JS file.
function execute(tool, args, env) {
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).filter(path.isAbsolute);
  for (const dir of dirs) {
    let binary = path.join(dir, process.platform === 'win32' ? tool + '.exe' : tool);
    if (!fs.existsSync(binary)) {
      if (process.platform !== 'win32' || tool !== 'codex') continue;
      const script = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      if (!fs.existsSync(script)) continue;
      binary = process.execPath;
      args = [script, ...args];
    }
    const result = spawnSync(binary, args, {
      env, encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.status !== 0) throw new Error(`${tool} ${args.includes('--json') ? 'inspection' : 'setup'} failed. See docs/installation/README.md.`);
    return result.stdout;
  }
  throw new Error(`${tool} CLI unavailable. See docs/installation/README.md for manual setup.`);
}

function list(run, tool, ...args) {
  const out = run(tool, [...args, 'list', '--json']);
  try {
    const rows = JSON.parse(out);
    if (Array.isArray(rows)) return rows;
  } catch { /* Never echo the host's raw configuration. */ }
  throw new Error(`Cannot read ${tool} inventory. Check the CLI version.`);
}

// Some Windows profiles cannot create junctions. Refresh a managed copy only while unmodified.
function codexSkill(src, target, release) {
  const file = path.join(target, 'SKILL.md');
  const marker = path.join(target, '.agentflow.json');
  const digest = (data) => createHash('sha256').update(data).digest('hex');
  if (same(target, src)) return { version: release, install() {} };
  const present = exists(target);
  const copy = exists(marker) && JSON.parse(fs.readFileSync(marker, 'utf8'));
  if (present && (!fs.lstatSync(target).isDirectory() || !copy || !same(copy.src, src) ||
      !exists(file) || !fs.lstatSync(file).isFile() || digest(fs.readFileSync(file)) !== copy.digest)) {
    throw new Error(`Existing or modified skill at ${target}. Review it manually.`);
  }
  return {
    version: copy?.version,
    install() {
      if (!present) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        try {
          fs.symlinkSync(src, target, process.platform === 'win32' ? 'junction' : 'dir');
          return;
        } catch (e) {
          if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(e.code)) throw e;
          fs.mkdirSync(target);
        }
      }
      const data = fs.readFileSync(path.join(src, 'SKILL.md'));
      writeFileAtomic(file, data);
      writeFileAtomic(marker, JSON.stringify({ src, version: release, digest: digest(data) }));
    },
  };
}

function codex({ root, env, run, io, apply, onlyInstalled }) {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const src = path.join(root, 'skills', NAME);
  const target = path.join(home, '.agents', 'skills', NAME);
  if (onlyInstalled && !exists(target)) return;
  const legacy = path.join(env.CODEX_HOME || path.join(home, '.codex'), 'skills', NAME);
  if (exists(legacy)) throw new Error(`Existing legacy skill at ${legacy}. Review it manually.`);
  const skill = codexSkill(src, target, version(root));
  const server = path.join(root, 'dist', 'server', 'main.js');
  const get = () => list(run, 'codex', 'mcp').find((entry) => entry.name === 'agentflow');
  const matches = (entry) => entry.enabled && entry.transport?.type === 'stdio' &&
    ['node', process.execPath].includes(entry.transport.command) &&
    entry.transport.args?.length === 1 && same(entry.transport.args[0], server);
  let entry;
  try {
    entry = get();
    if (entry && !matches(entry)) throw new Error('Existing agentflow MCP is disabled or configured differently. Check codex mcp get agentflow.');
    if (apply && !entry) {
      run('codex', ['mcp', 'add', 'agentflow', '--', 'node', server]);
      entry = get();
      if (!entry || !matches(entry)) throw new Error('Could not confirm Codex MCP registration.');
    }
  } catch (error) {
    io.log(`Expected Codex stdio server: node "${server}"`);
    throw error;
  }
  if (apply) skill.install();
  io.log(`Codex CLI + Desktop: skill ${apply ? version(root) : skill.version || 'missing'}, MCP ${entry ? 'registered' : 'missing'} (${target})`);
  if (apply) io.log('Start a new Codex session and select $agent-flow-preview.');
}

function claude({ root, env, run, io, apply, onlyInstalled }) {
  const standalone = path.join(toolDirs(env)['claude-code'], 'skills', NAME);
  if (exists(standalone)) throw new Error(`Existing standalone skill at ${standalone}. Keep just one installation.`);
  const installed = () => list(run, 'claude', 'plugin').filter((p) => p.id?.startsWith(NAME + '@'));
  const current = installed();
  let plugin = current[0];
  if (onlyInstalled && !plugin) return;
  if (current.length > 1 || (plugin && (plugin.id !== PLUGIN || plugin.scope !== 'user' || !plugin.enabled))) {
    throw new Error('Existing Claude plugin has a different scope, source or status. Review it in /plugin.');
  }
  if (apply) {
    const market = list(run, 'claude', 'plugin', 'marketplace').find((m) => m.name === NAME);
    if (!market) {
      run('claude', ['plugin', 'marketplace', 'add', root]);
    } else if (market.source === 'directory' && !same(market.path, root)) {
      throw new Error('Claude marketplace points to another directory. Check /plugin marketplace list.');
    } else if (market.source !== 'directory') {
      const repo = market.repo || market.url;
      if (!['AgaricPL/agent-flow-preview', 'https://github.com/AgaricPL/agent-flow-preview', 'https://github.com/AgaricPL/agent-flow-preview.git'].includes(repo)) {
        throw new Error('Unknown Claude marketplace source. Check /plugin marketplace list.');
      }
      run('claude', ['plugin', 'marketplace', 'update', NAME]);
    }
    if (!plugin || plugin.version !== version(root)) {
      run('claude', ['plugin', plugin ? 'update' : 'install', PLUGIN]);
      plugin = installed().find((p) => p.id === PLUGIN);
    }
    if (!plugin?.enabled || plugin.version !== version(root)) {
      throw new Error(`Claude plugin version ${plugin?.version || 'unknown'} differs from checkout or is disabled. Check /plugin.`);
    }
    io.log('Reload Claude Code plugins and start a local Code session in Desktop.');
  }
  io.log(`Claude Code CLI + Desktop (Code): plugin ${plugin?.version || 'missing'}`);
}

function cursor({ root, env, io, apply, onlyInstalled }) {
  const target = cursorPluginDest(env);
  if (onlyInstalled && !exists(target)) return;
  const standalone = path.join(toolDirs(env).cursor, 'skills', NAME);
  if (exists(standalone)) throw new Error(`Existing standalone skill at ${standalone}. Keep just one installation.`);
  if (apply) {
    syncCursorLocal({ repoRoot: root, dest: target });
    io.log('Reload the Cursor window and restart Cursor CLI.');
  }
  const files = ['mcp.json', 'dist/server/main.js', 'skills/' + NAME + '/SKILL.md'];
  const ready = files.every((file) => fs.existsSync(path.join(target, file)));
  io.log(`Cursor IDE + CLI: plugin ${ready ? version(target) : 'missing or incomplete'} (${target})`);
}

export async function integrations(command, args, {
  pluginRoot, env = process.env, io = console, run = execute, update = updatePlugin,
}) {
  const targets = args.filter((arg) => command !== 'doctor' || arg !== '--fix');
  const [target] = targets;
  const selected = Object.keys(HOSTS).filter((key) => target === key || HOSTS[key].includes(target));
  if (targets.length > 1 || (target && target !== 'all' && !selected.length)) {
    io.log(`Usage: agentflow ${command} [codex|claude|cursor|all]`);
    return 1;
  }
  const dirs = toolDirs(env);
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const detected = {
    codex: exists(env.CODEX_HOME || path.join(home, '.codex')) || exists(path.join(home, '.agents', 'skills', NAME)),
    claude: exists(dirs['claude-code']),
    cursor: exists(dirs.cursor),
  };
  const apply = command === 'install' || command === 'update';
  const hosts = selected.length ? selected : Object.keys(HOSTS).filter((h) => !apply || target === 'all' || detected[h]);
  if (!hosts.length) {
    io.log('No clients detected. Choose agentflow install codex, claude or cursor.');
    return 1;
  }
  const root = resolveSource(pluginRoot, env) || pluginRoot;
  if (command === 'update' && await update({ pluginRoot, env, io, refreshCursor: false })) return 1;
  io.log(`Agent Flow Preview ${version(root)} (${root})`);
  if (apply && !['skills/' + NAME + '/SKILL.md', 'dist/server/main.js'].every((p) => fs.existsSync(path.join(root, p)))) {
    io.log('Incomplete checkout. Check the skill and the bundled server.');
    return 1;
  }
  const onlyInstalled = command === 'update' && !target;
  let failed = false;
  for (const host of hosts) {
    if (!apply && !detected[host]) {
      io.log(`${HOSTS[host].join(' + ')}: not detected`);
      continue;
    }
    try {
      ({ codex, claude, cursor })[host]({ root, env, io, apply, onlyInstalled, run: (tool, argv) => run(tool, argv, env) });
    } catch (error) {
      io.log(`${host}: ${error.message}`);
      failed = true;
    }
  }
  if (apply && !failed) writeSourcePointer({ repoRoot: root, env });
  return apply && failed ? 1 : 0;
}
