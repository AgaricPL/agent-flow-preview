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

test('redact masks quoted values and keeps quotes', () => {
  assert.equal(redact('password="hunter2"'), 'password="***"');
  assert.equal(redact("TOKEN='abc123'"), "TOKEN='***'");
  assert.equal(redact('password="two words"'), 'password="***"');
});
test('redact masks prefixed/hyphenated keys', () => {
  assert.equal(redact('access_token=abc'), 'access_token=***');
  assert.equal(redact('client_secret=xyz'), 'client_secret=***');
  assert.equal(redact('x-api-key=abc'), 'x-api-key=***');
  assert.equal(redact('x-api-key: abc'), 'x-api-key: ***');
  assert.equal(redact('password: abc'), 'password: ***');
});
test('redact does not touch CLI flag forms or unrelated text', () => {
  assert.equal(redact('--password abc'), '--password abc');
  assert.equal(redact('tokenizer is fine'), 'tokenizer is fine');
});

test('redact masks unterminated quoted values', () => {
  assert.equal(redact('password="hunter2'), 'password="***');
  assert.equal(redact("secret='abc def"), "secret='***");
});
test('redact does not span newlines', () => {
  assert.equal(redact('token:\nfoo'), 'token:\nfoo');
  assert.equal(redact('password="abc\nnext line'), 'password="***\nnext line');
});
test('redact masks JSON-style pairs', () => {
  assert.equal(redact('{"password": "x"}'), '{"password": "***"}');
});
