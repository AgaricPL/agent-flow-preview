import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { agentflowHome, toolDirs, projectSlug } from '../../server/paths.js';

test('CLAUDE_CONFIG_DIR wins over home', () => {
  assert.equal(toolDirs({ CLAUDE_CONFIG_DIR: '/x/c' })['claude-code'], '/x/c');
});
test('tool dirs default to os.homedir()', () => {
  const d = toolDirs({});
  assert.equal(d['claude-code'], path.join(os.homedir(), '.claude'));
  assert.equal(d.cursor, path.join(os.homedir(), '.cursor'));
});
test('AGENTFLOW_HOME override', () => assert.equal(agentflowHome({ AGENTFLOW_HOME: '/t' }), '/t'));
test('agentflowHome defaults to ~/.agentflow', () => {
  assert.equal(agentflowHome({}), path.join(os.homedir(), '.agentflow'));
});
test('slug is stable and safe for spaces/backslashes', () => {
  const s = projectSlug('C:\\Work Dir\\My App');
  assert.match(s, /^my-app-[0-9a-f]{8}$/);
  assert.equal(s, projectSlug('C:\\Work Dir\\My App'));
});
test('Windows-style paths hash case-insensitively', () => {
  assert.equal(projectSlug('C:\\Work Dir\\My App'), projectSlug('c:\\work dir\\my app'));
});
test('POSIX paths hash case-sensitively', { skip: process.platform === 'win32' }, () => {
  assert.notEqual(projectSlug('/srv/My App'), projectSlug('/srv/my app'));
});
test('POSIX slug uses basename and sanitizes', () => {
  assert.match(projectSlug('/home/u/proj_one.v2'), /^proj-one-v2-[0-9a-f]{8}$/);
});
test('relative POSIX paths are resolved', () => {
  assert.equal(projectSlug('some/dir'), projectSlug(path.resolve('some/dir')));
});
