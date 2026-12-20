#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentflowHome, toolDirs, findPluginRoot } from '../server/paths.js';
import { loadConfig } from '../server/config/load.js';
import { generateAgents } from '../server/agents/generate.js';
import { AGENT_TOOLS } from '../server/hosts.js';
import { ensureDetachedBoard } from '../server/board/detach.js';
import { serveCommand } from '../server/board/serve.js';
import { openBrowser } from '../server/board/open.js';
import { integrations } from './integrations.js';
import { delivery, flowCommand } from './delivery.js';
import { capture, playwrightDoctor } from './playwright.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.url);
const RANGE = 10;
const USAGE = `Usage: agentflow <command>

Commands:
  open              Start (or reuse) the live board and open it in the browser
  serve             Run the board until its page is closed
  doctor [--fix]    Check the environment; --fix regenerates Claude Code and Cursor agent files
  install [target]  Install for detected clients or codex, cursor, claude, all
  version           Inspect installed client versions
  update, upgrade   Pull the source and synchronize installed clients
  git check         Prepare main; --continue resumes after a previous PR
  verify <run>      Record the staged tree before running tests
  git commit <run> "<message>"   Commit reviewed changes
  git publish <run> Push the verified revision and confirm the pull request
  capture <run> <scenario.json>  Run local Playwright assertions and save evidence
  report <run>      Rebuild a finished report
  end <run>         Print retrospective metrics and recommendations
  flow <tool>       Read MCP-compatible input from stdin`;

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
  return loadConfig({ pluginRoot, projectDir: process.cwd(), skill: 'agent-flow-preview', tool: 'claude-code', env });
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
          models = loadConfig({ pluginRoot, projectDir: process.cwd(), skill: 'agent-flow-preview', tool, env }).models;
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
    ['flow config', 'skills/agent-flow-preview/flow.yaml; ~/.agentflow/settings.yaml; <project>/.agentflow/agent-flow-preview.yaml'],
    ['run logs', '~/.agentflow/runs/<project>/<run-id>.log'],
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
  const board = await ensureDetachedBoard({
    basePort: basePortOf(cfg.settings),
    range: RANGE,
    home,
    pluginRoot: PLUGIN_ROOT,
    env,
    version: pkg.version,
    open: env.AGENTFLOW_NO_OPEN === '1' ? () => {} : openBrowser,
  });
  io.log(`AgentFlow board: ${board.url}`);
  io.log('The board stays up until the page is closed.');
  return 0;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = { log: console.log }) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'doctor') {
      io.log(formatDoctor(await doctor({ env, fix: rest.includes('--fix') })));
      io.log(playwrightDoctor(PLUGIN_ROOT));
      return integrations(cmd, rest, { env, pluginRoot: PLUGIN_ROOT, io });
    }
    if (cmd === 'open') return await openCommand(env, io);
    if (cmd === 'serve') return await serveCommand({ env, pluginRoot: PLUGIN_ROOT, io });
    if (['install','version','update','upgrade'].includes(cmd)) {
      return await integrations(cmd === 'upgrade' ? 'update' : cmd, rest, { env, pluginRoot: PLUGIN_ROOT, io });
    }
    if (['git','verify','report','end','flow','capture'].includes(cmd)) {
      let output;
      if (cmd === 'capture') output = await capture(PLUGIN_ROOT, rest);
      else if (cmd === 'flow') output = await flowCommand(rest[0], { pluginRoot: PLUGIN_ROOT, env });
      else {
        const cfg = load(PLUGIN_ROOT, env);
        if (cfg.warnings.some(w => w.message.includes('file skipped'))) throw new Error('Review invalid settings before continuing');
        output = delivery(cmd, rest, { env, settings: cfg.settings });
      }
      io.log(JSON.stringify(output));
      if (output.canContinue === false) return 2;
      return output.ok === false ? 1 : 0;
    }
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
