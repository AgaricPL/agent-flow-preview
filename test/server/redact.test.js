import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../../server/redact.js';

test('redact masks tokens and bearer headers', () =>
  assert.equal(redact('curl -H "Authorization: Bearer abc" x?token=123'), 'curl -H "Authorization: Bearer ***" x?token=***'));
test('redact masks password, secret, apikey, api_key', () => {
  assert.equal(redact('password=hunter2 secret=s3 apikey=k1 api_key=k2'), 'password=*** secret=*** apikey=*** api_key=***');
});
test('redact masks sk- keys', () => {
  assert.equal(redact('key sk-abcdEFGH1234_-ijklmnop end'), 'key *** end');
  assert.equal(redact('sk-short'), 'sk-short');
});
test('redact leaves plain text and non-strings alone', () => {
  assert.equal(redact('nothing here'), 'nothing here');
  assert.equal(redact(undefined), undefined);
});
