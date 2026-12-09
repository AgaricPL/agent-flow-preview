import fs from 'node:fs';
import path from 'node:path';
import { agentflowHome } from '../paths.js';
import { loadConfig } from '../config/load.js';
import { writeFileAtomic } from '../atomic.js';
import { startBoardServer } from './http.js';
import { probeBoard } from './ensure.js';
import { boardShouldExit, CLOSE_GRACE_MS, START_GRACE_MS } from './detach.js';

function trace(home, text) {
  try {
    fs.mkdirSync(home, { recursive: true });
    fs.appendFileSync(path.join(home, 'server.log'), `${new Date().toISOString()} ${text}\n`);
  } catch { /* logging is best effort */ }
}

function writeState(home, data) {
  try {
    fs.mkdirSync(home, { recursive: true });
    writeFileAtomic(path.join(home, 'server.json'), JSON.stringify(data));
  } catch { /* best effort */ }
}

function clearState(home, pid) {
  try {
    const file = path.join(home, 'server.json');
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (cur.pid === pid) fs.unlinkSync(file);
  } catch { /* already gone */ }
}

export async function serveLoop(board, opts = {}) {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const closeGraceMs = opts.closeGraceMs ?? CLOSE_GRACE_MS;
  const startGraceMs = opts.startGraceMs ?? START_GRACE_MS;
  const started = now();
  let ever = false;
  let quietSince = null;
  for (;;) {
    const clients = board.clientCount();
    const t = now();
    if (clients > 0) {
      ever = true;
      quietSince = null;
    } else if (ever) {
      quietSince ??= t;
    }
    if (boardShouldExit({
      everConnected: ever,
      clients,
      quietMs: quietSince == null ? 0 : t - quietSince,
      neverConnectedMs: t - started,
      closeGraceMs,
      startGraceMs,
    })) {
      await board.close();
      return;
    }
    await sleep(opts.tickMs ?? 500);
  }
}

async function claimPort({ base, range, probe, start, runsDir, webDir, version }) {
  for (let port = base; port < base + range; port++) {
    const hit = await probe(port);
    if (hit?.kind === 'agentflow') return { existing: port };
  }
  for (let port = base; port < base + range; port++) {
    const hit = await probe(port);
    if (hit?.kind !== 'refused') continue;
    try {
      const board = await start({ port, runsDir, webDir, version });
      return { board };
    } catch (e) {
      if (e?.code === 'EADDRINUSE') continue;
      throw e;
    }
  }
  const e = new Error('no free port for the board');
  e.code = 'no_port';
  throw e;
}

export async function serveCommand({
  env = process.env,
  pluginRoot,
  io = { log() {} },
  port,
  range = 10,
  probe = probeBoard,
  start = startBoardServer,
  now,
  sleep,
  tickMs,
  version,
} = {}) {
  const home = agentflowHome(env);
  let listenPort = port;
  if (!listenPort) {
    const cfg = loadConfig({ pluginRoot, projectDir: process.cwd(), skill: 'agent-flow-preview', tool: 'claude-code', env });
    listenPort = Number(cfg.settings?.options?.port) || 8787;
  }
  let pkgVersion = version;
  if (!pkgVersion) {
    try { pkgVersion = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8')).version; } catch { pkgVersion = '0.0.0'; }
  }
  const claimed = await claimPort({
    base: listenPort,
    range,
    probe,
    start,
    runsDir: path.join(home, 'runs'),
    webDir: path.join(pluginRoot, 'dist', 'web'),
    version: pkgVersion,
  });
  if (claimed.existing) {
    io.log(`AgentFlow board: http://127.0.0.1:${claimed.existing}`);
    return 0;
  }
  const board = claimed.board;
  writeState(home, { port: board.port, pid: process.pid, version: pkgVersion });
  trace(home, `serve start pid=${process.pid} port=${board.port}`);
  io.log(`AgentFlow board: http://127.0.0.1:${board.port}`);
  await serveLoop(board, { now, sleep, tickMs });
  clearState(home, process.pid);
  trace(home, `serve exit pid=${process.pid} port=${board.port}`);
  return 0;
}
