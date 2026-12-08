import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, writeFileSync, utimesSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { RunStore } from '../../server/runs/store.js';
import { projectSlug } from '../../server/paths.js';

const mk = (t0 = '2026-12-07T10:00:00Z') => {
  const dir = mkdtempSync(join(os.tmpdir(), 'afp-store-'));
  const clock = { t: new Date(t0) };
  const store = new RunStore(dir, { now: () => new Date(clock.t) });
  return { dir, clock, store };
};
const init = (o = {}) => ({ skill: 's', title: 'Fix login', tool: 'claude-code', projectDir: '/work/app', flowSnapshot: { id: 'f' }, ...o });

test('create writes under runs/<projectSlug>/<id>.json', () => {
  const { dir, store } = mk();
  const run = store.create(init({ projectDir: 'C:\\Work Dir\\my app' }));
  assert.ok(existsSync(join(dir, projectSlug('C:\\Work Dir\\my app'), run.id + '.json')));
  assert.match(run.id, /^\d{8}T\d{6}-fix-login$/);
  assert.equal(run.project, projectSlug('C:\\Work Dir\\my app'));
  assert.equal(run.status, 'running');
  assert.equal(run.currentStep, null);
  assert.equal(run.engine, null);
  assert.deepEqual([run.steps, run.deviations, run.unfixed], [[], [], []]);
  assert.equal(run.createdAt, '2026-12-07T10:00:00.000Z');
});
test('id slug is capped at 40 chars', () => {
  const { store } = mk();
  const run = store.create(init({ title: 'A very long Title '.repeat(10) }));
  assert.ok(run.id.split('-').slice(1).join('-').length <= 40);
});
test('same title same second gets -2, -3', () => {
  const { store } = mk();
  const a = store.create(init()), b = store.create(init()), c = store.create(init());
  assert.equal(b.id, a.id + '-2');
  assert.equal(c.id, a.id + '-3');
});
test('get returns null for unknown', () => {
  const { store } = mk();
  assert.equal(store.get('nope', 'nope'), null);
});
test('update is atomic and bumps updatedAt', () => {
  const { dir, clock, store } = mk();
  const run = store.create(init());
  clock.t = new Date('2026-12-07T10:05:00Z');
  const out = store.update(run.project, run.id, (r) => { r.status = 'done'; });
  assert.equal(out.status, 'done');
  assert.equal(out.updatedAt, '2026-12-07T10:05:00.000Z');
  assert.equal(store.get(run.project, run.id).status, 'done');
  assert.ok(!readdirSync(join(dir, run.project)).some((f) => f.endsWith('.tmp')));
});
test('update on unknown run throws unknown_run', () => {
  const { store } = mk();
  assert.throws(() => store.update('x', 'y', () => {}), (e) => e.code === 'unknown_run');
});
test('list returns newest first across projects, ignoring junk', () => {
  const { dir, clock, store } = mk();
  const a = store.create(init({ title: 'one', projectDir: '/p/a' }));
  clock.t = new Date('2026-12-07T11:00:00Z');
  const b = store.create(init({ title: 'two', projectDir: '/p/b' }));
  writeFileSync(join(dir, a.project, 'x.json.tmp'), '{}');
  writeFileSync(join(dir, a.project, 'bad.json'), '{nope');
  const l = store.list();
  assert.deepEqual(l.map((r) => r.id), [b.id, a.id]);
  assert.deepEqual(Object.keys(l[0]).sort(), ['createdAt', 'currentStep', 'id', 'project', 'skill', 'status', 'title', 'tool', 'updatedAt']);
  assert.equal(store.list({ limit: 1 }).length, 1);
});
test('list on missing dir is empty', () => {
  assert.deepEqual(new RunStore(join(os.tmpdir(), 'afp-nonexistent-xyz')).list(), []);
});
test('prune removes files older than N days', () => {
  const { dir, clock, store } = mk('2026-09-01T00:00:00Z');
  const old = store.create(init({ title: 'old' }));
  clock.t = new Date('2026-12-06T00:00:00Z');
  const fresh = store.create(init({ title: 'fresh' }));
  const log = join(dir, old.project, `${old.id}.log`);
  writeFileSync(log, 'start\n');
  const n = store.prune(60, new Date('2026-12-07T00:00:00Z').getTime());
  assert.equal(n, 1);
  assert.equal(existsSync(log), false);
  assert.equal(store.get(old.project, old.id), null);
  assert.ok(store.get(fresh.project, fresh.id));
});
test('prune falls back to file mtime when updatedAt is missing', () => {
  const { dir, store } = mk();
  const p = join(dir, 'proj-1');
  mkdirSync(p);
  const f = join(p, 'legacy.json');
  writeFileSync(f, '{}');
  const old = new Date('2026-01-01T00:00:00Z');
  utimesSync(f, old, old);
  assert.equal(store.prune(60, new Date('2026-12-07T00:00:00Z').getTime()), 1);
});
