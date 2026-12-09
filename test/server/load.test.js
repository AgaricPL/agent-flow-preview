import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../server/config/load.js';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = (n) => path.join(pluginRoot, 'test', 'fixtures', n);
const base = { pluginRoot, skill: 'agent-flow-preview', tool: 'claude-code' };
const empty = { AGENTFLOW_HOME: fixture('home-empty') };

test('defaults only: plugin flow, models, origins', () => {
  const c = loadConfig({ ...base, projectDir: fixture('home-empty'), env: empty });
  assert.equal(c.flow.name, 'agent-flow-preview');
  assert.deepEqual(c.models, { high: 'opus', mid: 'sonnet', low: 'haiku', effort: { high: 'high' } });
  assert.equal(c.settings.options.port, 8787);
  assert.equal(c.origins['flow.steps.verify.tier'], 'plugin');
  assert.equal(c.origins['settings.options.port'], 'plugin');
  assert.deepEqual(c.warnings, []);
  assert.equal(c.files.length, 2);
});

test('cursor defaults set high and low models', () => {
  const c = loadConfig({ ...base, tool: 'cursor', projectDir: fixture('home-empty'), env: empty });
  assert.deepEqual([c.models.high, c.models.mid, c.models.low], ['Grok 4.7', 'inherit', 'Composer 2.5']);
  assert.equal(c.models.effort.high, 'Extra High');
});

test('project layer overrides stage tier, origins recorded', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-override'), env: empty });
  assert.equal(c.flow.steps.verify.tier, 'mid');
  assert.equal(c.flow.steps.verify.agent, 'tester');
  assert.equal(c.origins['flow.steps.verify.tier'], 'project');
  assert.equal(c.origins['flow.steps.verify.agent'], 'plugin');
});

test('user settings flow section overrides flow; project wins over user', () => {
  const env = { AGENTFLOW_HOME: fixture('home-user-flow') };
  const u = loadConfig({ ...base, projectDir: fixture('home-empty'), env });
  assert.equal(u.flow.steps.verify.tier, 'high');
  assert.equal(u.flow.steps.review.tier, 'low');
  assert.equal(u.origins['flow.steps.verify.tier'], 'user');
  const p = loadConfig({ ...base, projectDir: fixture('proj-override'), env });
  assert.equal(p.flow.steps.verify.tier, 'mid');
  assert.equal(p.origins['flow.steps.verify.tier'], 'project');
  assert.equal(p.flow.steps.review.tier, 'low');
});

test('project settings options override with origin project', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-opts'), env: empty });
  assert.equal(c.settings.options.notifications, false);
  assert.equal(c.origins['settings.options.notifications'], 'project');
  assert.equal(c.origins['settings.options.split_tasks'], 'plugin');
});

test('project layer cannot change options.port or options.retention_days', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-opts'), env: empty });
  assert.equal(c.settings.options.port, 8787);
  assert.equal(c.settings.options.retention_days, 60);
  assert.equal(c.origins['settings.options.port'], 'plugin');
  assert.equal(c.origins['settings.options.retention_days'], 'plugin');
  for (const key of ['port', 'retention_days']) {
    const w = c.warnings.find((x) => x.message.includes(`options.${key} ignored in project layer`));
    assert.ok(w, key);
    assert.ok(w.path.endsWith('settings.yaml'));
    assert.ok(w.line > 0);
  }
});

test('project layer cannot change tier->model mapping', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-tries-models'), env: empty });
  assert.equal(c.models.low, 'haiku');
  assert.equal(c.settings.tools['claude-code'].models.low, 'haiku');
  assert.ok(c.warnings.some((w) => /tools\.\* ignored in project layer/.test(w.message)));
});

test('broken user YAML falls back to defaults with a warning', () => {
  const c = loadConfig({ ...base, projectDir: fixture('home-empty'), env: { AGENTFLOW_HOME: fixture('home-broken-yaml') } });
  assert.equal(c.models.high, 'opus');
  assert.ok(c.warnings[0].path.endsWith('settings.yaml'));
  assert.ok(c.warnings[0].line > 0);
});

test('non-object YAML root is skipped with a warning', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-list-root'), env: empty });
  assert.equal(c.settings.options.port, 8787);
  assert.ok(c.warnings.some((w) => w.path.endsWith('settings.yaml') && /mapping/.test(w.message)));
});

test('invalid merged flow falls back to plugin flow with warning', () => {
  const c = loadConfig({ ...base, projectDir: fixture('proj-bad-flow'), env: empty });
  assert.equal(c.flow.steps.plan.next, 'git_prep');
  assert.ok(c.warnings.some((w) => /unknown step 'nope'/.test(w.message)));
  assert.equal(c.origins['flow.steps.plan.next'], 'plugin');
});

test('missing plugin defaults throw (packaging bug)', () => {
  assert.throws(() => loadConfig({ ...base, pluginRoot: fixture('home-empty'), projectDir: fixture('home-empty'), env: empty }));
});

test('unknown skill with no flow file throws', () => {
  assert.throws(() => loadConfig({ ...base, skill: 'nope', projectDir: fixture('home-empty'), env: empty }));
});

test('an override saved under the old dev-loop name still applies', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'afp-legacy-'));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  mkdirSync(home, { recursive: true });
  mkdirSync(path.join(proj, '.agentflow'), { recursive: true });
  writeFileSync(path.join(home, 'settings.yaml'), 'version: 1\nflow:\n  dev-loop:\n    steps:\n      review: { tier: low }\n');
  writeFileSync(path.join(proj, '.agentflow', 'dev-loop.yaml'), 'steps:\n  verify: { tier: mid }\n');
  const c = loadConfig({ ...base, projectDir: proj, env: { AGENTFLOW_HOME: home } });
  assert.equal(c.flow.steps.review.tier, 'low');
  assert.equal(c.flow.steps.verify.tier, 'mid');
  assert.equal(c.origins['flow.steps.verify.tier'], 'project');
});
