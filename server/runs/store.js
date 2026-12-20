import fs from 'node:fs';
import path from 'node:path';
import { projectSlug } from '../paths.js';
import { writeFileAtomic } from '../atomic.js';

const pad = (n) => String(n).padStart(2, '0');

function stamp(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

function slugify(title) {
  const s = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return s || 'run';
}

function safeSegment(s) {
  if (!/^[A-Za-z0-9._-]+$/.test(s) || s === '.' || s === '..') {
    const e = new Error(`invalid path segment: ${s}`);
    e.code = 'unknown_run';
    throw e;
  }
  return s;
}

export class RunStore {
  constructor(runsDir, { now = () => new Date() } = {}) {
    this.dir = runsDir;
    this.now = now;
  }

  #file(project, id) {
    return path.join(this.dir, safeSegment(project), `${safeSegment(id)}.json`);
  }

  #write(file, run) {
    writeFileAtomic(file, JSON.stringify(run, null, 2));
  }

  create({ skill, title, tool, projectDir, flowSnapshot, projectRoot = projectDir }) {
    const project = projectSlug(projectRoot);
    const t = this.now();
    const base = `${stamp(t)}-${slugify(title)}`;
    const dir = path.join(this.dir, project);
    fs.mkdirSync(dir, { recursive: true });
    let id = base;
    for (let n = 2; ; n++) {
      try {
        fs.closeSync(fs.openSync(path.join(dir, id + '.json'), 'wx'));
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        id = base + '-' + n;
      }
    }
    const iso = t.toISOString();
    const run = {
      id, project, skill, title, tool, projectDir,
      status: 'running',
      createdAt: iso, updatedAt: iso,
      flowSnapshot,
      currentStep: null,
      engine: null,
      steps: [], deviations: [], unfixed: [],
    };
    this.#write(path.join(dir, `${id}.json`), run);
    return run;
  }

  get(project, id) {
    try {
      return JSON.parse(fs.readFileSync(this.#file(project, id), 'utf8'));
    } catch {
      return null;
    }
  }

  update(project, id, fn) {
    const lock = this.#file(project, id) + '.lock';
    let fd;
    try { fd = fs.openSync(lock, 'wx'); }
    catch (e) {
      if (e.code === 'ENOENT') throw Object.assign(new Error('Unknown run'), { code: 'unknown_run' });
      if (e.code !== 'EEXIST') throw e;
      throw new Error('Another writer holds the run lock. Check flow_status and retry.');
    }
    try { return this.#updateLocked(project, id, fn); }
    finally { fs.closeSync(fd); fs.unlinkSync(lock); }
  }

  #updateLocked(project, id, fn) {
    const run = this.get(project, id);
    if (!run) {
      const e = new Error(`unknown run: ${project}/${id}`);
      e.code = 'unknown_run';
      throw e;
    }
    fn(run);
    run.updatedAt = this.now().toISOString();
    this.#write(this.#file(project, id), run);
    return run;
  }

  #files() {
    const out = [];
    let projects;
    try { projects = fs.readdirSync(this.dir, { withFileTypes: true }); } catch { return out; }
    for (const p of projects) {
      if (!p.isDirectory()) continue;
      const pdir = path.join(this.dir, p.name);
      let names;
      try { names = fs.readdirSync(pdir); } catch { continue; }
      for (const n of names) if (n.endsWith('.json')) out.push(path.join(pdir, n));
    }
    return out;
  }

  list({ limit = 50, history = false } = {}) {
    const rows = [];
    for (const f of this.#files()) {
      try {
        const r = JSON.parse(fs.readFileSync(f, 'utf8'));
        rows.push({
          id: r.id, project: r.project, title: r.title, skill: r.skill, tool: r.tool,
          status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt, currentStep: r.currentStep,
          ...(history ? { retrospective: r.retrospective, pr: r.pr } : {}),
        });
      } catch { /* skip unparsable */ }
    }
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return rows.slice(0, limit);
  }

  prune(days, now = Date.now()) {
    const cutoff = now - days * 86400000;
    let count = 0;
    for (const f of this.#files()) {
      let ts;
      try { ts = Date.parse(JSON.parse(fs.readFileSync(f, 'utf8')).updatedAt); } catch { /* fall back */ }
      try {
        if (Number.isNaN(ts) || ts === undefined) ts = fs.statSync(f).mtimeMs;
        if (ts < cutoff) {
          fs.unlinkSync(f);
          try { fs.unlinkSync(f.replace(/\.json$/, '.log')); } catch { /* no log beside this run */ }
          count++;
        }
      } catch { /* ignore */ }
    }
    return count;
  }
}
