import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { validateFlow } from '../../server/flow/validate.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readYaml = (p) => parse(fs.readFileSync(path.join(root, p), 'utf8'));
const head = 'version: 1\nname: x\nstart: a\nsteps:\n';

test('default agent-flow-preview flow is valid with no errors', () => {
  const { errors } = validateFlow(readYaml('skills/agent-flow-preview/flow.yaml'));
  assert.deepEqual(errors, []);
});

test('default flow wires git stages and leaves them on', () => {
  const f = readYaml('skills/agent-flow-preview/flow.yaml');
  assert.equal(f.steps.plan.next, 'git_prep');
  assert.equal(f.steps.git_prep.next, 'impl');
  assert.equal(f.steps.summary.next, 'commit');
  assert.equal(f.steps.commit.next, 'pull_request');
  assert.equal(f.steps.pull_request.next, 'done');
  for (const k of ['git_prep', 'commit', 'pull_request']) {
    assert.notEqual(f.steps[k].enabled, false);
    assert.equal(typeof f.steps[k].instructions, 'string');
  }
  assert.equal(f.steps.impl.tier, 'inherit');
  assert.equal(f.steps.tests_ok.reset_attempts, true);
  const { warnings } = validateFlow(f);
  assert.deepEqual(warnings, []);
});

test('unknown next is an error with line', () => {
  const src = head + '  a: { type: stage, title: A, next: nope }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.equal(errors[0].line, 5);
  assert.match(errors[0].message, /unknown step 'nope'/);
});

test('unknown start is an error', () => {
  const src = 'version: 1\nname: x\nstart: zzz\nsteps:\n  a: { type: end, title: A }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.ok(errors.some((e) => /unknown step 'zzz'/.test(e.message) && e.line === 3));
});

test('gate with unknown var is an error', () => {
  const src = head + '  a: { type: gate, title: G, when: { var: foo, is: 1 }, yes: b, no: b }\n  b: { type: end, title: B }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.ok(errors.some((e) => /unknown variable 'foo'/.test(e.message)));
});

test('cycle without gate is an error', () => {
  const src = head + '  a: { type: stage, title: A, next: b }\n  b: { type: stage, title: B, next: a }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.ok(errors.some((e) => /cycle without a gate/.test(e.message)));
});

test('cycle through a gate is allowed', () => {
  const src = head +
    '  a: { type: stage, title: A, next: g }\n' +
    '  g: { type: gate, title: G, when: { var: attempt, lt: 2 }, yes: a, no: e }\n' +
    '  e: { type: end, title: E }\n';
  assert.deepEqual(validateFlow(parse(src), src).errors, []);
});

test('unreachable step warns', () => {
  const src = head + '  a: { type: end, title: A }\n  lonely: { type: end, title: L }\n';
  const { errors, warnings } = validateFlow(parse(src), src);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => /unreachable/.test(w.message) && w.line === 6));
});

test('disabled stages count as graph nodes (reachable, no warning)', () => {
  const src = head + '  a: { type: stage, title: A, next: d }\n  d: { type: stage, title: D, enabled: false, next: e }\n  e: { type: end, title: E }\n';
  const r = validateFlow(parse(src), src);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('tier without agent warns', () => {
  const src = head + '  a: { type: stage, title: A, tier: low, next: e }\n  e: { type: end, title: E }\n';
  const { errors, warnings } = validateFlow(parse(src), src);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => /tier without agent is advisory only/.test(w.message)));
});

test('tier inherit without agent does not warn', () => {
  const src = head + '  a: { type: stage, title: A, tier: inherit, next: e }\n  e: { type: end, title: E }\n';
  assert.deepEqual(validateFlow(parse(src), src).warnings, []);
});

test('unknown fields and bad enum are rejected', () => {
  const src = head + '  a: { type: stage, title: A, next: e, bogus: 1, tier: huge }\n  e: { type: end, title: E }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.ok(errors.some((e) => /bogus/.test(e.message)));
  assert.ok(errors.some((e) => /tier/.test(e.path)));
  assert.ok(errors.every((e) => e.line === 5));
});

test('gate when needs exactly one operator', () => {
  const src = head + '  a: { type: gate, title: G, when: { var: attempt, lt: 2, gt: 1 }, yes: e, no: e }\n  e: { type: end, title: E }\n';
  assert.ok(validateFlow(parse(src), src).errors.length > 0);
  const src2 = head + '  a: { type: gate, title: G, when: { var: attempt }, yes: e, no: e }\n  e: { type: end, title: E }\n';
  assert.ok(validateFlow(parse(src2), src2).errors.length > 0);
});

test('bad step key and non-object doc are errors, never throw', () => {
  const src = head + '  Bad-Key: { type: end, title: E }\n';
  assert.ok(validateFlow(parse(src), src).errors.length > 0);
  assert.ok(validateFlow(null).errors.length > 0);
  assert.ok(validateFlow([]).errors.length > 0);
});

test('iterate_from must name a stage', () => {
  const src = 'version: 1\nname: x\nstart: a\niterate_from: b\nsteps:\n  a: { type: stage, title: A, next: b }\n  b: { type: end, title: B }\n';
  const { errors } = validateFlow(parse(src), src);
  assert.ok(errors.some((e) => /iterate_from must name a stage/.test(e.message) && e.line === 4));
  assert.deepEqual(validateFlow(parse(src.replace('iterate_from: b', 'iterate_from: a'))).errors, []);
});
