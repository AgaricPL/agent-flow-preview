import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderReport } from '../../server/features/report.js';

const shot = (id, phase, iteration) => ({ id, phase, iteration, criterionId: 'ui', kind: 'screenshot', path: id + '.png' });
const feature = {
  title: 'Preview', steps: [], agents: [], files: [], unfixed: [], passes: [],
  retrospective: { metrics: {}, recommendations: [] },
  goal: { criteria: [{ id: 'ui', verification: 'screenshot', status: 'passed' }] },
  evidence: [shot('before','before'), shot('after','after')],
};

test('report pairs only latest shots in the same iteration, escapes checks and handles absent baselines', () => {
  const html = renderReport({ ...feature, memoryChanges: ['<learning>'],
    evidence: [shot('early','before','A'), ...feature.evidence, shot('latest','after'),
      { kind: 'test', assertion: { expected: '<expected>', actual: false, passed: false } }] });
  assert.match(html, /VERIFIED/);
  assert.match(html, /&lt;learning&gt;/);
  assert.match(html, /Expected &lt;expected&gt; · Actual false/);
  assert.equal(html.match(/class="compare"/g).length, 1);
  assert.match(html.split('class="overlay"')[0], /ev-before.*ev-latest/);
  const single = renderReport({ ...feature, evidence: [shot('before','before','A'),shot('after','after','B')],
    goal: { criteria: [{ id: 'ui', newPage: true, status: 'pending' }] } });
  assert.doesNotMatch(single, /class="compare"/);
  assert.match(single, /NOT VERIFIED/);
  assert.match(single, /New page/);
});

test('offline report allows slider and pixel difference under its CSP', async t => {
  const installed = fs.existsSync(chromium.executablePath());
  if (!installed && !fs.existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')) return t.skip('No local Chromium');
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'af-report-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const browser = await chromium.launch(installed ? {} : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 730 } });
  page.setDefaultTimeout(5000);
  for (const e of feature.evidence) {
    await page.setContent('<body style="background:' + (e.phase === 'before' ? 'red' : 'blue') + '">');
    await page.screenshot({ path: path.join(folder, e.path) });
  }
  const file = path.join(folder, 'index.html');
  fs.writeFileSync(file, renderReport(feature));
  await page.goto(pathToFileURL(file).href);
  await page.getByText('Slider', { exact: true }).click();
  await page.getByRole('slider').press('ArrowRight');
  const layer = page.locator('.overlay img + img');
  assert.match(await layer.evaluate(el => getComputedStyle(el).clipPath), /51%/);
  await page.getByText('Diff', { exact: true }).click();
  assert.equal(await layer.evaluate(el => getComputedStyle(el).mixBlendMode), 'difference');
  assert.equal(await page.getByRole('slider').isVisible(), false);
  await page.getByText('Side by side').click();
  assert.equal(await page.locator('.gallery').isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});
