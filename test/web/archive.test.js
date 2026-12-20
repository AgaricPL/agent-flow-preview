import test from 'node:test';
import assert from 'node:assert/strict';
import { matches, featureFile, pullRequest, insightTotals, fmtBytes } from '../../web/src/archive.js';

const row = {
  project: 'demo-shop',
  id: 'run-1',
  status: 'done',
  title: 'Customer CSV export',
  createdAt: new Date(2026, 11, 20, 0, 5).toISOString(),
  pr: { url: 'https://github.com/acme/demo-shop/pull/42', branch: 'feat/csv' },
};

test('archive combines project, status and local day with branch, PR and title terms', () => {
  const filters = { project: 'demo-shop', status: 'done', date: '2026-12-20', query: '#42 SHOP feat/CSV customer' };
  assert.equal(matches(row, filters), true);
  assert.equal(matches(row, { ...filters, status: 'running' }), false);
  assert.equal(matches(row, { ...filters, date: '2026-12-19' }), false);
  assert.equal(matches(row, { ...filters, project: 'demo' }), false);
  assert.equal(matches({ ...row, pr: undefined }, { query: '#42' }), false);
  assert.equal(matches({ ...row, pr: undefined }, {}), true);
});

test('feature links keep nested media in the local archive and reject traversal', () => {
  const root = '/api/features/demo-shop/run-1/';
  assert.equal(featureFile(row), root + 'index.html');
  assert.equal(featureFile(row, 'screenshots\\after.png'), root + 'screenshots/after.png');
  assert.equal(featureFile(row, 'test #1.png'), root + 'test%20%231.png');
  for (const path of ['../run-2/x.png', '/file', 'C:\\Users\\secret', 'https://host/file', 'a/../file']) {
    assert.equal(featureFile(row, path), null);
  }
  assert.equal(featureFile({ ...row, project: '..' }), null);
  assert.equal(pullRequest(row).number, '42');
  assert.equal(pullRequest({ pr: { url: 'javascript:alert(1)' } }), null);
});

test('insights distinguish unknown measurements from zero and exclude malformed data', () => {
  const totals = insightTotals([{}, { retrospective: { metrics: { agents: 2, approvals: 0 } } },
    { retrospective: { metrics: { agents: 3, totalSeconds: 30, approvals: 'n/a' } } }]);
  assert.deepEqual(totals, { agents: 5, approvals: 0, totalSeconds: 30 });
  assert.equal(fmtBytes(0), '0 B');
  assert.equal(fmtBytes(1024 ** 3), '1.0 GB');
  assert.equal(fmtBytes(), '—');
});
