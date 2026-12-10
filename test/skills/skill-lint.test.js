import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { findPrivate } from '../../scripts/check-private.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = path.join(root, 'skills', 'agent-flow-preview', 'SKILL.md');

function load() {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, 'SKILL.md must start with a --- frontmatter block');
  return { meta: YAML.parse(m[1]), body: m[2] };
}

test('agent-flow-preview SKILL.md frontmatter parses with name and description', () => {
  const { meta } = load();
  assert.equal(meta.name, 'agent-flow-preview');
  assert.equal(typeof meta.description, 'string');
  assert.ok(meta.description.trim().length > 0);
});

test('agent-flow-preview SKILL.md body mentions every flow tool', () => {
  const { body } = load();
  for (const tool of ['flow_start', 'flow_step', 'flow_event', 'flow_finish']) {
    assert.ok(body.includes(tool), `body must mention ${tool}`);
  }
});

test('agent-flow-preview SKILL.md has a Fallback section', () => {
  const { body } = load();
  assert.match(body, /^#+\s*Fallback\b/m);
});

test('agent-flow-preview names both tools and the cursor settings key', () => {
  const { body } = load();
  assert.match(body, /claude-code/);
  assert.match(body, /cursor/);
  assert.match(body, /tools\.cursor\.models/);
});

test('agent-flow-preview SKILL.md contains no private data', () => {
  const { body } = load();
  assert.equal(findPrivate(body).length, 0);
});

test('agent-flow-preview SKILL.md covers resume, notes, finish and iterations', () => {
  const { body } = load();
  assert.match(body, /^#+\s*Iterations\b/m);
  assert.match(body, /iteration_start/);
  assert.match(body, /^#+\s*Resume\b[\s\S]*?flow_status[\s\S]*?current/m);
  assert.match(body, /note[^.]*does not advance the flow/);
  assert.match(body, /flow_finish` only after the `end` directive/);
  assert.match(body, /remaining: "unreported"/);
});

test('agent-flow-preview SKILL.md leaves subagents and test timing to the agent', () => {
  const { body } = load();
  assert.match(body, /You decide whether to use it/);
  assert.match(body, /whole test suite\s+once/);
  assert.doesNotMatch(body, /run that subagent/);
});
