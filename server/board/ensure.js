import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { startBoardServer } from './http.js';
import { openBrowser } from './open.js';

// Resolves { kind: 'agentflow', clients } | { kind: 'refused' } | { kind: 'other' }
function probe(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (b.length < 4096) b += c; });
      res.on('end', () => {
        try {
          const j = JSON.parse(b);
          if (j && j.app === 'agentflow') return fin({ kind: 'agentflow', clients: Number(j.clients) || 0 });
        } catch { /* not ours */ }
        fin({ kind: 'other' });
      });
      res.on('error', () => fin({ kind: 'other' }));
    });
    req.on('timeout', () => { req.destroy(); fin({ kind: 'other' }); });
    req.on('error', (e) => fin({ kind: e.code === 'ECONNREFUSED' ? 'refused' : 'other' }));
  });
}

function writeServerJson(home, data) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const file = path.join(home, 'server.json');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  } catch { /* best effort */ }
}

/** Resolves { url, owner, opened }; `opened` means browser open scheduled; skipped later if a client connects. */
export async function ensureBoard({ basePort = 8787, range = 10, runsDir, webDir, home, version, open = openBrowser, openDelayMs = 1500 }) {
  let result = null;
  let server = null;
  for (let port = basePort; port < basePort + range && !result; port++) {
    const p = await probe(port);
    if (p.kind === 'agentflow') {
      result = { port, owner: false, clients: p.clients };
    } else if (p.kind === 'refused') {
      try {
        server = await startBoardServer({ port, runsDir, webDir, version });
        result = { port: server.port, owner: true };
        if (home) writeServerJson(home, { port: server.port, pid: process.pid, version });
      } catch (e) {
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') {
          // Possibly lost a start race: give the winner up to ~1s to answer, then reuse it.
          for (let i = 0; i < 10 && !result; i++) {
            const q = await probe(port);
            if (q.kind === 'agentflow') result = { port, owner: false, clients: q.clients };
            else if (i < 9) await new Promise((r) => setTimeout(r, 100));
          }
        }
      }
    }
  }
  if (!result) {
    const e = new Error(`no free port in ${basePort}-${basePort + range - 1}`);
    e.code = 'no_port';
    throw e;
  }
  const url = `http://127.0.0.1:${result.port}`;
  const enabled = process.env.AGENTFLOW_NO_OPEN !== '1';
  let timer = null;
  if (enabled) {
    timer = setTimeout(async () => {
      let clients = result.clients ?? 0;
      if (result.owner) clients = server.clientCount();
      else { const h = await probe(result.port); clients = h.kind === 'agentflow' ? h.clients : 1; }
      if (clients === 0) { try { open(url); } catch { /* ignore */ } }
    }, openDelayMs);
    timer.unref?.();
  }
  return {
    url, owner: result.owner, opened: enabled,
    async close() { clearTimeout(timer); if (server) await server.close(); },
  };
}
