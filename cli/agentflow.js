#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentflowHome, toolDirs, findPluginRoot } from '../server/paths.js';
import { loadConfig } from '../server/config/load.js';
import { generateAgents } from '../server/agents/generate.js';
import { AGENT_TOOLS } from '../server/hosts.js';
import { ensureBoard } from '../server/board/ensure.js';
import { openBrowser } from '../server/board/open.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.url);
const RANGE = 10;
const USAGE = `Usage: agentflow <command>

Commands:
  open            Start (or reuse) the live board and open it in the browser
  doctor [--fix]  Check the environment; --fix regenerates Claude Code and Cursor agent files`;

function probeBoard(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (b.length < 4096) b += c; });
      res.on('end', () => {
        try { fin(JSON.parse(b)?.app === 'agentflow'); } catch { fin(false); }
      });
      res.on('error', () => fin(false));
    });
    req.on('timeout', () => { req.destroy(); fin(false); });
    req.on('error', () => fin(false));
  });
}

export function basePortOf(settings) {
  return Number(settings?.options?.port) || 8787;
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function load(pluginRoot, env) {
  return loadConfig({ pluginRoot, projectDir: process.cwd(), skill: 'dev-loop', tool: 'claude-code', env });
}

export async function doctor({ env = process.env, pluginRoot = PLUGIN_ROOT, fix = false, basePort } = {}) {
  const dirs = toolDirs(env);
  const tools = {};
  for (const [name, p] of Object.entries(dirs)) {
    const agentsDir = path.join(p, 'agents');
    const exists = isDir(p);
    tools[name] = { path: p, exists, agentsDir, agentsDirExists: exists && isDir(agentsDir) };
  }
  let cfg = null;
  let configWarnings = [];
  try {
    cfg = load(pluginRoot, env);
    configWarnings = cfg.warnings;
  } catch (e) {
    configWarnings = [{ message: e.message }];
  }
  const start = basePort ?? basePortOf(cfg?.settings);
  let url = null;
  for (let port = start; port < start + RANGE && !url; port++) {
    if (await probeBoard(port)) url = `http://127.0.0.1:${port}`;
  }
  const result = { node: process.version, agentflowHome: agentflowHome(env), toolDirs: tools, board: { url }, configWarnings };
  if (fix && cfg) {
    result.agents = {};
    for (const tool of AGENT_TOOLS) {
      let models = cfg.models;
      if (tool !== 'claude-code') {
        try {
          models = loadConfig({ pluginRoot, projectDir: process.cwd(), skill: 'dev-loop', tool, env }).models;
        } catch (e) {
          configWarnings.push({ message: e.message });
          continue;
        }
      }
      result.agents[tool] = generateAgents({ tool, agentsDir: tools[tool].agentsDir, models });
    }
  }
  return result;
}

export function formatDoctor(r) {
  const rows = [
    ['node', r.node],
    ['agentflow home', r.agentflowHome],
    ...Object.entries(r.toolDirs).map(([n, t]) => [n, `${t.path} (${t.exists ? 'found' : 'missing'}; agents/ ${t.agentsDirExists ? 'present' : 'absent'})`]),
    ['board', r.board.url ?? 'not running'],
    ['config warnings', r.configWarnings.length ? String(r.configWarnings.length) : 'none'],
  ];
  const w = Math.max(...rows.map(([k]) => k.length));
  const out = rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`);
  for (const x of r.configWarnings) out.push(`  - ${x.path ? `${x.path}${x.line ? `:${x.line}` : ''}: ` : ''}${x.message}`);
  if (r.agents) {
    for (const [tool, a] of Object.entries(r.agents)) {
      out.push(`agents ${tool}  written ${a.written.length}, unchanged ${a.unchanged.length}, skipped ${a.skipped.length}, removed ${a.removed.length}`);
    }
  }
  return out.join('\n');
}

async function openCommand(env, io) {
  const cfg = load(PLUGIN_ROOT, env);
  const home = agentflowHome(env);
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'));
  // The board's own open step skips when clients are connected; `open` always opens, so do it here.
  const board = await ensureBoard({
    basePort: basePortOf(cfg.settings),
    range: RANGE,
    runsDir: path.join(home, 'runs'),
    webDir: path.join(PLUGIN_ROOT, 'dist', 'web'),
    home,
    version: pkg.version,
    open: () => {},
  });
  io.log(`AgentFlow board: ${board.url}`);
  if (env.AGENTFLOW_NO_OPEN !== '1') openBrowser(board.url);
  if (!board.owner) return 0;
  io.log('Serving the board. Press Ctrl+C to stop.');
  await new Promise((resolve) => {
    const stop = async () => { await board.close(); resolve(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return 0;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = { log: console.log }) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'doctor') {
      io.log(formatDoctor(await doctor({ env, fix: rest.includes('--fix') })));
      return 0;
    }
    if (cmd === 'open') return await openCommand(env, io);
  } catch (e) {
    io.log(`agentflow: ${e.message}`);
    return 1;
  }
  io.log(USAGE);
  return 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; });
}
