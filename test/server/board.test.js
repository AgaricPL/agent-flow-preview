import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { startBoardServer } from '../../server/board/http.js';
import { ensureBoard } from '../../server/board/ensure.js';
import { RunStore } from '../../server/runs/store.js';

process.env.AGENTFLOW_NO_OPEN = '';
const tmp = (p) => mkdtempSync(join(os.tmpdir(), `afp-${p}-`));
const get = (port, path) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path }, (res) => {
    let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
  }).on('error', reject);
});
const getHost = (port, path, host) => new Promise((resolve, reject) => {
  const req = http.get({ host: '127.0.0.1', port, path, setHost: host !== null, headers: host === null ? {} : { host } }, (res) => {
    let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', reject);
});
const getJson = async (port, path) => JSON.parse((await get(port, path)).body);
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const init = (o = {}) => ({ skill: 's', title: 'T', tool: 'claude-code', projectDir: '/work/app', flowSnapshot: { id: 'f' }, ...o });
const mkWeb = () => { const d = tmp('web'); writeFileSync(join(d, 'index.html'), '<html>BOARD</html>'); writeFileSync(join(d, 'app.js'), 'x=1'); return d; };
const sse = (port) => new Promise((resolve) => {
  const events = [];
  const req = http.get({ host: '127.0.0.1', port, path: '/api/stream' }, (res) => {
    res.setEncoding('utf8'); res.on('data', (c) => events.push(c));
    resolve({ req, res, events });
  });
  req.on('error', () => {});
});
const waitFor = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(30); } return false; };
const opts = (extra = {}) => ({ runsDir: join(tmp('runs'), 'runs'), webDir: mkWeb(), version: '1.2.3', ...extra });

test('health identifies agentflow', async () => {
  const s = await startBoardServer({ port: 0, ...opts() });
  try {
    const h = await getJson(s.port, '/api/health');
    assert.deepEqual(h, { app: 'agentflow', version: '1.2.3', clients: 0 });
  } finally { await s.close(); }
});

test('runs list and run detail, 404 for missing/invalid', async () => {
  const o = opts();
  const store = new RunStore(o.runsDir);
  const s = await startBoardServer({ port: 0, ...o });
  try {
    const run = store.create(init());
    const list = await getJson(s.port, '/api/runs');
    assert.equal(list.length, 1);
    assert.deepEqual(await getJson(s.port, `/api/runs/${run.project}/${run.id}`), run);
    const miss = await get(s.port, '/api/runs/nope/nothing');
    assert.equal(miss.status, 404);
    assert.deepEqual(JSON.parse(miss.body), { error: 'not_found' });
    const bad = await get(s.port, '/api/runs/..%2F..%2Fx/y');
    assert.equal(bad.status, 404);
    assert.deepEqual(JSON.parse(bad.body), { error: 'not_found' });
  } finally { await s.close(); }
});

test('static files, SPA fallback, traversal guard', async () => {
  const s = await startBoardServer({ port: 0, ...opts() });
  try {
    assert.match((await get(s.port, '/')).body, /BOARD/);
    const js = await get(s.port, '/app.js');
    assert.equal(js.body, 'x=1');
    assert.match(js.headers['content-type'], /javascript/);
    assert.match((await get(s.port, '/some/route')).body, /BOARD/);
    const t = await get(s.port, '/..%2f..%2fpackage.json');
    assert.doesNotMatch(t.body, /agent-flow-preview/);
    const raw = await new Promise((resolve) => {
      const c = net.connect(s.port, '127.0.0.1', () => c.write('GET /../../../../etc/passwd HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let b = ''; c.on('data', (d) => (b += d)); c.on('end', () => resolve(b));
    });
    assert.doesNotMatch(raw, /root:/);
  } finally { await s.close(); }
});

test('missing web build serves hint page', async () => {
  const s = await startBoardServer({ port: 0, ...opts({ webDir: join(tmp('nowhere'), 'dist') }) });
  try {
    const r = await get(s.port, '/');
    assert.match(r.body, /board not built, run npm run build:web/);
  } finally { await s.close(); }
});

test('SSE emits run event when a run file changes; clientCount; close ends streams', async () => {
  const o = opts();
  const store = new RunStore(o.runsDir);
  const s = await startBoardServer({ port: 0, ...o });
  const c = await sse(s.port);
  try {
    assert.ok(await waitFor(() => s.clientCount() === 1));
    assert.equal((await getJson(s.port, '/api/health')).clients, 1);
    const run = store.create(init());
    assert.ok(await waitFor(() => c.events.join('').includes('event: run')), 'run event');
    const text = c.events.join('');
    assert.ok(text.includes(`data: ${JSON.stringify({ project: run.project, id: run.id })}`), text);
  } finally {
    const ended = new Promise((r) => c.res.on('close', r));
    await s.close();
    await ended;
    assert.equal(s.clientCount(), 0);
  }
});

test('SSE sends ping on interval', async () => {
  const s = await startBoardServer({ port: 0, pingMs: 50, ...opts() });
  const c = await sse(s.port);
  try {
    assert.ok(await waitFor(() => c.events.join('').includes(': ping')));
  } finally { await s.close(); }
});

test('port taken by another program → next port', async () => {
  const free = await freePort();
  const other = net.createServer((sock) => sock.end('nope')).listen(free, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const home = tmp('home');
  const r = await ensureBoard({ basePort: free, home, open: () => {}, openDelayMs: 0, ...opts() });
  try {
    assert.equal(new URL(r.url).port, String(free + 1));
    assert.equal(r.owner, true);
    const sj = JSON.parse(readFileSync(join(home, 'server.json'), 'utf8'));
    assert.equal(sj.port, free + 1); assert.equal(sj.pid, process.pid); assert.equal(sj.version, '1.2.3');
  } finally { r.close && await r.close(); other.close(); }
});

test('all ports exhausted → no_port', async () => {
  const free = await freePort();
  const other = net.createServer((sock) => sock.end('nope')).listen(free, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  try {
    await assert.rejects(ensureBoard({ basePort: free, range: 1, home: tmp('home'), open: () => {}, openDelayMs: 0, ...opts() }), { code: 'no_port' });
  } finally { other.close(); }
});

test('second ensure reuses first server, both runs listed', async () => {
  const p = await freePort();
  const o = opts();
  const a = await ensureBoard({ basePort: p, home: tmp('home'), open: () => {}, openDelayMs: 0, ...o });
  const b = await ensureBoard({ basePort: p, home: tmp('home'), open: () => {}, openDelayMs: 0, ...o });
  try {
    assert.equal(a.owner, true);
    assert.equal(b.owner, false); assert.equal(a.url, b.url);
    const storeA = new RunStore(o.runsDir); const storeB = new RunStore(o.runsDir);
    storeA.create(init({ projectDir: '/work/a' })); storeB.create(init({ projectDir: '/work/b' }));
    assert.equal((await getJson(p, '/api/runs')).length, 2);
  } finally { await a.close(); }
});

test('opens browser when no clients, once', async () => {
  const p = await freePort();
  const calls = [];
  const a = await ensureBoard({ basePort: p, home: tmp('home'), open: (u) => calls.push(u), openDelayMs: 20, ...opts() });
  try {
    assert.ok(await waitFor(() => calls.length === 1));
    assert.equal(calls[0], a.url);
  } finally { await a.close(); }
});

test('does not open browser when a client is connected', async () => {
  const p = await freePort();
  const calls = [];
  const a = await ensureBoard({ basePort: p, home: tmp('home'), open: (u) => calls.push(u), openDelayMs: 300, ...opts() });
  const c = await sse(p);
  try {
    await sleep(500);
    assert.deepEqual(calls, []);
  } finally { c.req.destroy(); await a.close(); }
});

test('reusing a server uses its client count for the open decision', async () => {
  const p = await freePort();
  const o = opts();
  const a = await ensureBoard({ basePort: p, home: tmp('home'), open: () => {}, openDelayMs: 0, ...o });
  const c = await sse(p);
  const calls = [];
  try {
    const b = await ensureBoard({ basePort: p, home: tmp('home'), open: (u) => calls.push(u), openDelayMs: 50, ...o });
    assert.equal(b.owner, false);
    await sleep(250);
    assert.deepEqual(calls, []);
  } finally { c.req.destroy(); await a.close(); }
});

test('AGENTFLOW_NO_OPEN=1 disables opening', async () => {
  const p = await freePort();
  const calls = [];
  process.env.AGENTFLOW_NO_OPEN = '1';
  try {
    const a = await ensureBoard({ basePort: p, home: tmp('home'), open: (u) => calls.push(u), openDelayMs: 20, ...opts() });
    await sleep(200);
    assert.deepEqual(calls, []);
    assert.equal(a.opened, false);
    await a.close();
  } finally { process.env.AGENTFLOW_NO_OPEN = ''; }
});

test('concurrent ensureBoard on the same port yields one board and one owner', async () => {
  const p = await freePort();
  const o = opts();
  const rs = await Promise.all([1, 2, 3].map(() => ensureBoard({ basePort: p, home: tmp('home'), open: () => {}, openDelayMs: 0, ...o })));
  try {
    assert.equal(new Set(rs.map((r) => r.url)).size, 1);
    assert.equal(rs.filter((r) => r.owner).length, 1);
  } finally { for (const r of rs) await r.close(); }
});

test('requests with a foreign Host header are refused (DNS rebinding)', async () => {
  const o = opts();
  new RunStore(o.runsDir).create(init());
  const s = await startBoardServer({ port: 0, ...o });
  try {
    for (const p of ['/', '/index.html', '/api/runs', '/api/health', '/api/stream', '/api/runs/a/b']) {
      for (const host of [`evil.example:${s.port}`, 'evil.example', `127.0.0.1:${s.port + 1}`, `localhost.evil.example:${s.port}`, null]) {
        const r = await getHost(s.port, p, host);
        // Node itself answers 400 to a request without Host (requireHostHeader).
        assert.equal(r.status, host === null ? 400 : 403, `${p} with Host ${host}`);
        assert.doesNotMatch(r.body, /BOARD|"title"/);
      }
    }
    for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`, `LOCALHOST:${s.port}`]) {
      assert.equal((await getHost(s.port, '/api/runs', host)).status, 200, host);
      assert.equal((await getHost(s.port, '/', host)).status, 200, host);
    }
  } finally { await s.close(); }
});
