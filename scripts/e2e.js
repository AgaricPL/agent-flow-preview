import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { startBoardServer } from '../server/board/http.js';
import { createTools } from '../server/mcp/tools.js';

const pluginRoot = fileURLToPath(new URL('../', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentflow-browser-'));
const project_dir = path.join(home, 'demo-shop');
fs.mkdirSync(project_dir);
const board = await startBoardServer({ port: 0, runsDir: path.join(home, 'runs'), webDir: path.join(pluginRoot,'dist/web'), version: '2' });
const url = 'http://127.0.0.1:' + board.port;
const tools = createTools({ pluginRoot, env: { AGENTFLOW_HOME: home }, deps: { ensureBoard: async () => ({ url }) } });
const issues = [];
let browser, page;
console.log('Playwright output:', home);
try {
  const started = await tools.flow_start({ title: 'Agent Flow · Parallel work', project_dir, tool: 'codex-cli', publish: false,
    task: 'Browser acceptance scenario with simulated agent events. Verify the goal, dependencies, details and archive.' });
  assert.equal(started.ok, true, started.message);
  const { run_id, staging_dir } = started;
  async function send(tool, args) {
    const result = await tools[tool]({ run_id, ...args });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  }
  const step = (step, vars, summary) => send('flow_step', { step, status: 'done', vars, summary });
  const event = (type, id, fields) => send('flow_event', { type, data: { id, ...fields } });
  await step('git_check', { 'git.ready': true }, 'Isolated browser fixture, no external repository.');
  await step('gather');
  await send('flow_goal', { title: 'Track three agents in one live plan', criteria: [
    { id: 'graph', description: 'Show three delegated tasks', verification: 'screenshot', baselineReason: 'Live board smoke test' },
    { id: 'details', description: 'Open details from a live node', verification: 'screenshot', baselineReason: 'Live board smoke test' },
    { id: 'events', description: 'Verify status changes over SSE', verification: 'test' },
  ] });
  await step('goal');
  const agents = [
    { id: 'data', role: 'Backend', task: 'Record progress events' },
    { id: 'ui', role: 'Frontend', task: 'Draw task dependencies' },
    { id: 'qa', role: 'QA', task: 'Verify live updates', dependsOn: ['data', 'ui'] },
  ];
  for (const a of agents) await event('agent_planned', a.id, { ...a, step: 'impl' });
  await step('plan');
  await step('git_prep');
  await event('agent_started', 'data');
  await event('agent_started', 'ui');
  browser = await chromium.launch({ headless: true });
  const size = { width: 1560, height: 980 };
  const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: staging_dir, size } });
  page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => issues.push(e.message));
  const shot = async name => {
    const file = path.join(staging_dir, name + '.png');
    await page.screenshot({ path: file, animations: 'disabled' });
    return file;
  };
  const tab = name => page.locator('.page-nav').getByText(name, { exact: true }).click();
  await page.goto(url);
  await page.locator('.agent-node').nth(2).waitFor();
  await page.locator('.agent-timeline summary').click();
  await page.waitForTimeout(600);
  const observations = {graph: await page.locator('.agent-node').count() === 3};
  const live = await shot('live');
  await page.locator('.agent-node').filter({ hasText: 'Frontend' }).click();
  await page.getByLabel('Agent details').waitFor();
  await page.waitForTimeout(350);
  observations.details = await page.getByLabel('Agent details').isVisible();
  const detail = await shot('details');
  await page.getByLabel('Close details').click();
  await page.locator('.theme-toggle').click();
  await page.locator('.theme-toggle').click();
  await page.locator('html[data-theme="dark"]').waitFor({ state: 'attached' });
  await page.waitForTimeout(450);
  await shot('dark');
  await page.locator('.theme-toggle').click();
  await event('agent_completed', 'data', { summary: 'Test fixture produced a progress event.' });
  await event('agent_completed', 'ui', { summary: 'Dependencies rendered.' });
  await event('agent_started', 'qa');
  await page.locator('.agent-node.is-completed').nth(1).waitFor();
  await page.getByText('2 completed', { exact: true }).waitFor();
  await page.locator('.goal-panel summary').click();
  await page.waitForTimeout(500);
  await shot('goal');
  await page.getByRole('button', { name: /Collapse agents/ }).click();
  await page.locator('.agent-node').first().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /Expand agents/ }).click();
  await page.locator('.agent-node').nth(2).waitFor();
  await event('agent_completed', 'qa', { summary: 'Live status changes confirmed.' });
  await page.getByText('3 completed', { exact: true }).waitFor();
  await step('impl');
  await step('verify', { 'tests.result': 'pass' }, 'Three nodes, details, collapse and live updates passed in Chromium.');
  const test = path.join(staging_dir, 'result.json');
  fs.writeFileSync(test, JSON.stringify({ expected: 3, actual: await page.locator('.agent-node').count(), completed: 3 }));
  for (const [criterionId, kind, source] of [['graph','screenshot',live],['details','screenshot',detail],['events','test',test]]) {
    await send('flow_evidence', { id: criterionId, label: criterionId, kind, source, criterionId, phase:'after' });
    if (kind === 'screenshot') {
      const check = path.join(staging_dir, criterionId + '.json');
      fs.writeFileSync(check, JSON.stringify({ expected:true, actual: observations[criterionId] }));
      await send('flow_evidence', {id:criterionId+'-check', label:criterionId, kind:'test', source:check, criterionId});
    }
  }
  await page.getByText('3/3 passed').waitFor();
  await page.locator('.proof-links a').nth(2).waitFor();
  await step('evidence');
  await step('review');
  await step('summary');
  const done = await send('flow_finish', { status: 'done', summary: 'Chromium showed three agent nodes and live status updates. This demo uses scripted events.' });
  await tab('Features');
  await page.locator('.feature-card img').first().waitFor();
  const search = page.getByRole('searchbox');
  await search.fill('no-such-item');
  await page.getByText('No matching results.').waitFor();
  await page.getByText('Reset', { exact: true }).click();
  await page.locator('.feature-card img').first().evaluate(img => img.decode());
  await shot('features');
  const link = await page.locator('.report-link').getAttribute('href');
  assert.equal((await page.request.get(new URL(link, url).href)).status(), 200);
  await tab('Insights');
  await page.locator('.metric-list').first().waitFor();
  await shot('insights');
  await tab('Settings');
  await page.locator('.settings-grid').waitFor();
  await tab('History');
  await page.getByLabel('All statuses').selectOption('done');
  await page.getByText('Open diagram', { exact: false }).click();
  await page.locator('.goal-panel').waitFor();
  await page.goto(pathToFileURL(done.report).href);
  await page.locator('img').first().evaluate(img => img.decode());
  await shot('report');
  const video = page.video();
  await ctx.close();
  await video.saveAs(path.join(staging_dir, 'demo.webm'));
  assert.deepEqual(issues, []);
  console.log('Verified', staging_dir, done.report);
} catch (e) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(home, 'error.png') });
  console.error(issues);
  throw e;
} finally {
  await browser?.close();
  await board.close();
}
