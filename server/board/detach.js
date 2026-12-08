import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { probeBoard } from './ensure.js';
import { openBrowser } from './open.js';

// A refresh drops the SSE client for a moment. Wait before treating that as "page closed".
export const CLOSE_GRACE_MS = 15_000;
// A board nobody ever opens should not stay forever.
export const START_GRACE_MS = 30 * 60_000;

export function boardShouldExit({
  everConnected, clients, quietMs, neverConnectedMs,
  closeGraceMs = CLOSE_GRACE_MS, startGraceMs = START_GRACE_MS,
}) {
  if (everConnected) return clients === 0 && quietMs >= closeGraceMs;
  return neverConnectedMs >= startGraceMs;
}

export function spawnDetached(execPath, args, env) {
  const child = spawn(execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env,
  });
  child.on('error', () => {});
  child.unref();
  return child;
}

async function findBoard(basePort, range, probe) {
  for (let port = basePort; port < basePort + range; port++) {
    const hit = await probe(port);
    if (hit?.kind === 'agentflow') return `http://127.0.0.1:${port}`;
  }
  return null;
}

/**
 * Reuse a running board, or start one in its own process.
 * This process does not own it: closing the MCP session must not stop the page.
 */
export async function ensureDetachedBoard({
  basePort = 8787,
  range = 10,
  home,
  pluginRoot,
  env = process.env,
  open = openBrowser,
  spawn: spawnImpl = spawnDetached,
  execPath = process.execPath,
  probe = probeBoard,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  waitMs = 10_000,
} = {}) {
  const existing = await findBoard(basePort, range, probe);
  if (existing) return { url: existing, owner: false, opened: false, async close() {} };

  // The repo has the source CLI. An installed plugin only has the bundle.
  const sourceCli = path.join(pluginRoot, 'cli', 'agentflow.js');
  const script = fs.existsSync(sourceCli) ? sourceCli : path.join(pluginRoot, 'dist', 'cli', 'agentflow.js');
  const childEnv = { ...env };
  if (home) childEnv.AGENTFLOW_HOME = home;
  spawnImpl(execPath, [script, 'serve'], childEnv);

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const url = await findBoard(basePort, range, probe);
    if (url) {
      if (env.AGENTFLOW_NO_OPEN !== '1') {
        try { open(url); } catch { /* the page can still be opened by hand */ }
      }
      return { url, owner: false, opened: true, async close() {} };
    }
    await sleep(100);
  }
  const e = new Error('board did not start');
  e.code = 'no_port';
  throw e;
}
