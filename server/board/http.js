import { comparisonCsp } from '../features/comparison.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { RunStore } from '../runs/store.js';
import { archiveFile, archiveSettings, listFeatures, readManifest, regularFile } from '../features/storage.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
  '.jpeg': 'image/jpeg', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.log': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};
const HINT = '<!doctype html><meta charset="utf-8"><title>Agent Flow Preview</title>' +
  '<body style="font-family:sans-serif;padding:2rem"><h1>Agent Flow Preview</h1><p>board not built, run npm run build:web</p></body>';
const SEG = /^[A-Za-z0-9._-]+$/;

function sendJson(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(s);
}

function serveFeature(req, res, home, store, pathname) {
  try {
    const [, , , project, id, ...parts] = pathname.split('/').map(decodeURIComponent);
    const root = archiveSettings(home).features.directory;
    const rel = parts.join('/');
    const file = archiveFile(root, { project, id }, rel);
    let data;
    try { data = readManifest(root, project, id); }
    catch {
      data = store.get(project, id);
      if (data?.status !== 'running' || parts.length !== 2) throw new Error();
    }
    const document = rel === 'index.html' || rel === 'summary.md';
    const media = /^(screenshots|videos|tests|traces)\/[\w.-]+\.(png|jpe?g|webm|mp4|txt|log|json|zip)$/;
    if (!document && !(media.test(rel) && data.evidence.some((item) => item.path === rel))) throw new Error();
    const { size } = regularFile(file);
    const headers = {
      'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" + (rel === 'index.html' ? '; ' + comparisonCsp : ''),
    };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { 'content-range': 'bytes */' + size });
      return res.end();
    }
    if (range) headers['content-range'] = 'bytes ' + start + '-' + end + '/' + size;
    res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch {
    return sendJson(res, 404, { error: 'not_found' });
  }
}

// Walk the runs tree: returns Map<file, mtimeMs> of *.json files (ignores *.tmp).
function scan(dir) {
  const out = new Map();
  let projects = [];
  try { projects = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    let files = [];
    try { files = fs.readdirSync(path.join(dir, p.name), { withFileTypes: true }); } catch { continue; }
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.json')) continue;
      try { out.set(`${p.name}/${f.name}`, fs.statSync(path.join(dir, p.name, f.name)).mtimeMs); } catch { /* gone */ }
    }
  }
  return out;
}

export async function startBoardServer({ port, runsDir, webDir, version, pingMs = 15000, pollMs = 1000, debounceMs = 100 }) {
  fs.mkdirSync(runsDir, { recursive: true });
  const store = new RunStore(runsDir);
  const home = path.dirname(runsDir);
  const clients = new Set();
  const timers = new Set();
  const pending = new Map();
  let closed = false;
  let known; let poll; let ping; let watcher = null;

  const broadcast = (project, id) => {
    const msg = `event: run\ndata: ${JSON.stringify({ project, id })}\n\n`;
    for (const res of clients) res.write(msg);
  };
  const notify = (rel) => {
    const m = /^([^\\/]+)[\\/]([^\\/]+)\.json$/.exec(rel);
    if (!m || closed) return;
    const key = `${m[1]}/${m[2]}`;
    clearTimeout(pending.get(key));
    const t = setTimeout(() => { pending.delete(key); if (!closed) broadcast(m[1], m[2]); }, debounceMs);
    t.unref?.();
    pending.set(key, t);
  };

  function serveStatic(req, res, pathname) {
    if (!fs.existsSync(path.join(webDir, 'index.html'))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(HINT);
    }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
    const root = path.resolve(webDir);
    let file = path.resolve(root, '.' + path.posix.normalize('/' + rel));
    const inside = file === root || file.startsWith(root + path.sep);
    let st = null;
    if (inside) { try { st = fs.statSync(file); } catch { st = null; } }
    if (!inside || !st || !st.isFile()) file = path.join(root, 'index.html');
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(buf);
    });
  }

  // DNS rebinding guard: a page on another origin can resolve its own name to
  // 127.0.0.1, but its requests still carry that name in Host.
  let allowedHosts = new Set();
  const server = http.createServer((req, res) => {
    if (!allowedHosts.has(String(req.headers.host ?? '').toLowerCase())) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('forbidden host');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400); return res.end(); }
    const { pathname } = url;
    if (pathname === '/api/health') return sendJson(res, 200, { app: 'agentflow', version, clients: clients.size });
    if (pathname === '/api/runs') return sendJson(res, 200, store.list(url.searchParams.get('all') === '1' ? { limit: Infinity, history: true } : {}));
    if (pathname === '/api/features' || pathname === '/api/settings') {
      try {
        const rows = listFeatures(home);
        if (pathname === '/api/features') return sendJson(res, 200, rows);
        const archiveBytes = rows.reduce((total, f) => total + (f.sizeBytes ?? 0), 0);
        return sendJson(res, 200, { ...archiveSettings(home), archiveBytes });
      } catch {
        return sendJson(res, 503, { error: 'archive_unavailable' });
      }
    }
    if (pathname.startsWith('/api/features/')) return serveFeature(req, res, home, store, pathname);
    if (pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      res.on('close', () => clients.delete(res));
      return;
    }
    const m = /^\/api\/runs\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (m) {
      let project; let id;
      try { project = decodeURIComponent(m[1]); id = decodeURIComponent(m[2]); } catch { return sendJson(res, 404, { error: 'not_found' }); }
      let run = null;
      if (SEG.test(project) && SEG.test(id)) { try { run = store.get(project, id); } catch { run = null; } }
      return run ? sendJson(res, 200, run) : sendJson(res, 404, { error: 'not_found' });
    }
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not_found' });
    serveStatic(req, res, pathname);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  server.on('error', () => {});

  // Start watchers/timers only after a successful listen so a failed bind leaks nothing.
  known = scan(runsDir);
  poll = setInterval(() => {
    const now = scan(runsDir);
    for (const [f, mt] of now) if (known.get(f) !== mt) notify(f);
    known = now;
  }, pollMs);
  poll.unref?.();
  try {
    watcher = fs.watch(runsDir, { recursive: true }, (_ev, name) => { if (name) notify(String(name)); });
    watcher.on('error', () => {});
  } catch { watcher = null; }
  ping = setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, pingMs);
  ping.unref?.();
  const actual = server.address().port;
  allowedHosts = new Set([`127.0.0.1:${actual}`, `localhost:${actual}`]);

  return {
    port: actual,
    clientCount: () => clients.size,
    close() {
      closed = true;
      clearInterval(poll); clearInterval(ping);
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      try { watcher?.close(); } catch { /* ignore */ }
      for (const res of clients) res.end();
      clients.clear();
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
