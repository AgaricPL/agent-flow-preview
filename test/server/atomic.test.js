import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from '../../server/atomic.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'afp-atomic-'));
const busy = (code) => Object.assign(new Error(code), { code });

test('writes the file and leaves no temp file', () => {
  const file = path.join(tmpDir(), 'a.json');
  writeFileAtomic(file, '{"a":1}');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['a.json']);
});

test('retries a rename that fails with EPERM/EBUSY/EACCES, then succeeds', () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const file = path.join(tmpDir(), 'r.json');
    fs.writeFileSync(file, 'old');
    let calls = 0;
    const sleeps = [];
    const rename = (a, b) => { calls++; if (calls <= 2) throw busy(code); fs.renameSync(a, b); };
    writeFileAtomic(file, 'new', { rename, sleep: (ms) => sleeps.push(ms) });
    assert.equal(calls, 3, code);
    assert.equal(sleeps.length, 2, code);
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['r.json']);
  }
});

test('gives up after the attempt limit, removes the temp file and rethrows', () => {
  const file = path.join(tmpDir(), 'g.json');
  let calls = 0;
  const rename = () => { calls++; throw busy('EBUSY'); };
  assert.throws(() => writeFileAtomic(file, 'x', { rename, sleep: () => {}, attempts: 10 }), { code: 'EBUSY' });
  assert.equal(calls, 10);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test('other rename errors are not retried', () => {
  const file = path.join(tmpDir(), 'o.json');
  let calls = 0;
  const rename = () => { calls++; throw busy('ENOSPC'); };
  assert.throws(() => writeFileAtomic(file, 'x', { rename, sleep: () => {} }), { code: 'ENOSPC' });
  assert.equal(calls, 1);
});

test('default sleep blocks for roughly the backoff', () => {
  const file = path.join(tmpDir(), 's.json');
  let calls = 0;
  const rename = (a, b) => { calls++; if (calls === 1) throw busy('EPERM'); fs.renameSync(a, b); };
  const t = Date.now();
  writeFileAtomic(file, 'x', { rename, backoffMs: 20 });
  assert.ok(Date.now() - t >= 15);
});
