import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseMemoryEvent, saveMemory, readMemory } from '../../server/features/memory.js';

const lesson = { kind: 'learning', problem: 'Broken navbar', cause: 'Old assets', prevention: 'Build theme' };

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  let id = 0;
  const save = (memoryEvents, options = {}) => saveMemory(home, {
    project: 'demo', title: 'Update navbar', id: 'run-' + ++id, status: 'done', memoryEvents, ...options,
  });
  return { home, save, read: (task, retry) => readMemory(home, 'demo', task, retry) };
}

test('relevant lessons only, once per run, with an escalation after three occurrences', t => {
  const { home, save, read } = setup(t);
  save([lesson, lesson]);
  save([{ ...lesson, problem: 'BROKEN navbar' }]);
  assert.match(save([lesson]).changes[0], /regression/);
  assert.equal(read('theme').learnings[0].count, 3);
  assert.deepEqual(read('invoice').learnings, []);
  assert.deepEqual(readMemory(home, 'other', 'navbar').learnings, []);
  const { learningsPath } = save(Array.from({ length: 20 }, (_, i) => ({ ...lesson, problem: 'Header ' + i })));
  assert.equal(read('Header').learnings.length, 3);
  assert.equal(read('navbar').learnings.length, 0);
  assert.match(fs.readFileSync(path.join(path.dirname(learningsPath), 'archive.md'), 'utf8'), /L-001/);
});

test('blocked run, failed retry, successful retry and explicit resolution', t => {
  const { save, read } = setup(t);
  save([], { status: 'aborted', goal: { criteria: [{ status: 'blocked', description: 'No browser' }] } });
  assert.equal(read('', 'I-001').retry.reason, 'No browser');
  assert.deepEqual(save([], { retryId: 'I-001', status: 'failed', unfixed: ['No staging'] }).openIds, ['I-001']);
  assert.equal(read('', 'I-001').retry.count, 2);
  assert.equal(read('', 'I-001').retry.reason, 'No staging');
  assert.deepEqual(save([], { retryId: 'I-001' }).openIds, []);
  assert.throws(() => read('', 'I-001'));
  save([lesson]);
  save([{ kind: 'resolve', id: 'L-001', resolution: 'Regression test added' }]);
  assert.deepEqual(read('theme').learnings, []);
});

test('rejects project junctions and linked memory files', t => {
  const { home, save, read } = setup(t);
  const { impossiblePath } = save([lesson]);
  const dir = path.dirname(impossiblePath);
  try {
    fs.symlinkSync(dir, path.join(home, 'projects', 'alias'), 'junction');
    assert.throws(() => readMemory(home, 'alias', 'navbar'), /without links/);
    fs.linkSync(path.join(dir, 'memory.json'), path.join(home, 'copy'));
  } catch (e) {
    if (e.code === 'EPERM') return t.skip('Link creation is restricted');
    throw e;
  }
  assert.throws(() => read('navbar'), /without links/);
});

test('redacts input, rejects unknown fields, protects project paths and skips idle writes', t => {
  const { home, save } = setup(t);
  assert.throws(() => parseMemoryEvent({ ...lesson, extra: true }));
  assert.throws(() => readMemory(home, '..', ''));
  const { impossiblePath } = save([{ kind: 'impossible', category: 'missing_access', task: 'Visit dashboard',
    reason: 'token=example', required: 'Request access' }]);
  assert.doesNotMatch(fs.readFileSync(impossiblePath, 'utf8'), /example/);
  const old = fs.statSync(impossiblePath).mtimeMs;
  assert.deepEqual(save([]).changes, []);
  assert.equal(fs.statSync(impossiblePath).mtimeMs, old);
});
