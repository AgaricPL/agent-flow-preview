import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentFrontmatter } from '../../server/hosts.js';

test('claude-code keeps effort as its own field', () => {
  assert.deepEqual(agentFrontmatter('claude-code', 'opus', 'high'), { model: 'opus', effort: 'high' });
  assert.deepEqual(agentFrontmatter('claude-code', 'haiku', undefined), { model: 'haiku', effort: null });
});

test('cursor folds a single-token effort into the model id', () => {
  assert.deepEqual(agentFrontmatter('cursor', 'composer-2.5', 'high'), { model: 'composer-2.5[effort=high]', effort: null });
});

test('cursor does not fold effort into a model that already has brackets', () => {
  assert.deepEqual(agentFrontmatter('cursor', 'composer-2.5[fast=false]', 'high'), { model: 'composer-2.5[fast=false]', effort: null });
});

test('cursor drops effort that is not a single token', () => {
  assert.deepEqual(agentFrontmatter('cursor', 'composer-2.5', 'high value'), { model: 'composer-2.5', effort: null });
  assert.deepEqual(agentFrontmatter('cursor', 'composer-2.5', 'a"b'), { model: 'composer-2.5', effort: null });
});
