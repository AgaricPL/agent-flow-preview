import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPrivate } from '../../scripts/check-private.js';

test('flags Windows user paths and ticket hosts, passes clean text', () => {
  assert.equal(findPrivate('see C:\\Users\\john\\x').length, 1);
  assert.equal(findPrivate('https://acme.atlassian.net/browse/X-1').length, 1);
  assert.equal(findPrivate('plain README text').length, 0);
});

test('flags auth folders and local dev paths', () => {
  assert.equal(findPrivate('cat /.auth/token').length, 1);
  assert.equal(findPrivate('D:/Laragon/www').length, 1);
});

test('extra phrases come from .private-phrases when present', () => {
  assert.equal(findPrivate('Foo Corp', ['foo corp']).length, 1);
  assert.equal(findPrivate('Foo Corp').length, 0);
});

test('results carry pattern and index', () => {
  const [hit] = findPrivate('x C:\\Users\\a');
  assert.equal(typeof hit.pattern, 'string');
  assert.equal(hit.index, 2);
});
