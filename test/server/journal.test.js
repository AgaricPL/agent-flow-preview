import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { journalLine, pushJournal, appendRunLog } from '../../server/runs/journal.js';

test('journal line names the step, status and next stage', () => {
  const line = journalLine({
    at: '2026-12-08T12:00:00.000Z', kind: 'step', step: 'impl', status: 'done', next: 'verify', text: 'shipped\nit',
  });
  assert.equal(line, '2026-12-08T12:00:00.000Z step impl done → verify  shipped it');
});

test('pushJournal keeps a bounded list on the run', () => {
  const run = {};
  for (let i = 0; i < 405; i++) pushJournal(run, { at: `t${i}`, kind: 'note', text: `n${i}` });
  assert.equal(run.journal.length, 400);
  assert.equal(run.journal[0].text, 'n5');
  assert.equal(run.journal.at(-1).text, 'n404');
});

test('appendRunLog writes the line beside the run', () => {
  const dir = mkdtempSync(join(os.tmpdir(), 'afp-log-'));
  const file = join(dir, 'proj', 'run-1.log');
  appendRunLog(file, 'one');
  appendRunLog(file, 'two');
  assert.equal(readFileSync(file, 'utf8'), 'one\ntwo\n');
});
