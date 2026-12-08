import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import path from 'node:path';
import { boardShouldExit, ensureDetachedBoard } from '../../server/board/detach.js';
import { serveLoop, serveCommand } from '../../server/board/serve.js';

test('the page closing is what ends the board', () => {
  assert.equal(boardShouldExit({ everConnected: true, clients: 0, quietMs: 15_000, neverConnectedMs: 0 }), true);
  assert.equal(boardShouldExit({ everConnected: true, clients: 0, quietMs: 14_999, neverConnectedMs: 0 }), false);
  assert.equal(boardShouldExit({ everConnected: true, clients: 1, quietMs: 99_000, neverConnectedMs: 0 }), false);
  assert.equal(boardShouldExit({ everConnected: false, clients: 0, quietMs: 0, neverConnectedMs: 30 * 60_000 }), true);
  assert.equal(boardShouldExit({ everConnected: false, clients: 0, quietMs: 0, neverConnectedMs: 1000 }), false);
});

test('a refresh inside the grace does not end the board', async () => {
  const steps = [
    { t: 0, n: 1 },
    { t: 0, n: 0 },
    { t: 1000, n: 1 },
    { t: 2000, n: 0 },
    { t: 16_000, n: 0 },
    { t: 17_000, n: 0 },
  ];
  let i = 0;
  let closedAt = null;
  await serveLoop({
    clientCount: () => steps[Math.min(i, steps.length - 1)].n,
    close: async () => { closedAt = i; },
  }, {
    now: () => steps[Math.min(i, steps.length - 1)].t,
    sleep: async () => { i += 1; },
    closeGraceMs: 15_000,
    startGraceMs: 10 ** 9,
  });
  assert.equal(closedAt, 5);
});

test('a board nobody opens exits after the start grace', async () => {
  const times = [0, 1000, 30 * 60_000];
  let i = 0;
  let closed = false;
  await serveLoop({
    clientCount: () => 0,
    close: async () => { closed = true; },
  }, {
    now: () => times[Math.min(i, times.length - 1)],
    sleep: async () => { i += 1; },
    closeGraceMs: 15_000,
    startGraceMs: 30 * 60_000,
  });
  assert.equal(closed, true);
});

test('an existing board is reused and not spawned', async () => {
  let spawned = 0;
  const board = await ensureDetachedBoard({
    basePort: 8787,
    range: 2,
    pluginRoot: 'plugin',
    env: { AGENTFLOW_NO_OPEN: '1' },
    probe: async () => ({ kind: 'agentflow' }),
    spawn: () => { spawned += 1; },
  });
  assert.equal(board.url, 'http://127.0.0.1:8787');
  assert.equal(board.owner, false);
  assert.equal(spawned, 0);
});

test('a missing board is spawned detached and not owned', async () => {
  let up = false;
  const spawned = [];
  const opened = [];
  const board = await ensureDetachedBoard({
    basePort: 8790,
    range: 1,
    home: mkdtempSync(join(os.tmpdir(), 'afp-home-')),
    pluginRoot: 'plugin',
    env: {},
    probe: async () => (up ? { kind: 'agentflow' } : { kind: 'refused' }),
    spawn: (exe, args, env) => { spawned.push({ exe, args, env }); up = true; },
    open: (url) => opened.push(url),
    sleep: async () => {},
    waitMs: 1000,
  });
  assert.equal(board.owner, false);
  assert.equal(board.url, 'http://127.0.0.1:8790');
  assert.deepEqual(spawned[0].args, [path.join('plugin', 'dist', 'cli', 'agentflow.js'), 'serve']);
  assert.equal(opened.length, 1);
  assert.equal(typeof spawned[0].env.AGENTFLOW_HOME, 'string');
});

test('serve leaves an already running board alone', async () => {
  const code = await serveCommand({
    env: { AGENTFLOW_HOME: mkdtempSync(join(os.tmpdir(), 'afp-serve-')) },
    pluginRoot: 'plugin',
    port: 8787,
    probe: async () => ({ kind: 'agentflow' }),
    start: async () => { throw new Error('should not bind'); },
    io: { log() {} },
  });
  assert.equal(code, 0);
});
