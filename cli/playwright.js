import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';
import { agentflowHome } from '../server/paths.js';
import { RunStore } from '../server/runs/store.js';
import { folder, regularFile } from '../server/features/storage.js';

const selector = z.string().trim().min(1).max(500);
const scenario = z.strictObject({
  url: z.string().max(2048),
  steps: z.array(z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('fill'), selector, value: z.string().max(5000) }),
    z.strictObject({ action: z.literal('click'), selector }),
    z.strictObject({ action: z.literal('visible'), selector }),
    z.strictObject({ action: z.literal('text'), selector, value: z.string().min(1).max(2000) }),
    z.strictObject({ action: z.literal('screenshot') }),
  ])).min(1).max(100),
  mask: z.array(selector).max(50).default([]),
  video: z.boolean().default(false),
  traceOnFailure: z.boolean().default(false),
  testData: z.boolean().default(false),
});

function readScenario(file) {
  if (regularFile(file).size > 256 * 1024) throw new Error('Scenario exceeds 256 KiB.');
  let config;
  try { config = scenario.parse(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch { throw new Error('Invalid capture JSON. See docs/playwright.md for supported actions.'); }
  const last = config.steps.findLast((s) => s.action !== 'screenshot');
  if (!['visible', 'text'].includes(last?.action)) throw new Error('End the scenario with a visible or text assertion.');
  if ((config.video || config.traceOnFailure) && (!config.testData || config.mask.length)) {
    throw new Error('Video and traces require synthetic testData and cannot use screenshot masks.');
  }
  const url = URL.canParse(config.url) && new URL(config.url);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use an HTTP(S) URL on localhost, 127.0.0.1 or [::1] without credentials.');
  }
  return { ...config, url };
}

function resolvePlaywright(pluginRoot) {
  for (const dir of new Set([pluginRoot, process.cwd()])) {
    const load = createRequire(path.resolve(dir, 'package.json'));
    try { return { load, entry: load.resolve('playwright') }; }
    catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  }
  return null;
}

function systemBrowser() {
  const candidates = process.platform === 'win32' ? [
    ['Chrome', path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe')],
    ['Edge', path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')],
  ] : [['Chrome', '/usr/bin/google-chrome'], ['Chromium', '/usr/bin/chromium']];
  return candidates.find(([, file]) => fs.existsSync(file));
}

export function playwrightDoctor(pluginRoot) {
  const pkg = resolvePlaywright(pluginRoot);
  if (!pkg) return 'Missing. Install playwright and Chromium in the project.';
  // Never run a project's packages during a diagnostics check.
  const browser = systemBrowser();
  return 'Playwright found · ' + (browser ? 'system ' + browser[0] + ' available' : 'verify Chromium with a capture');
}

async function runStep(page, step, screenshot) {
  if (step.action === 'screenshot') return screenshot();
  const element = page.locator(step.selector);
  if (step.action === 'click') return element.click();
  if (step.action === 'fill') return element.fill(step.value);
  if (step.action === 'visible') return element.waitFor({ state: 'visible' });
  const expected = step.value.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
  return element.filter({ hasText: new RegExp('^' + expected + '$') }).waitFor({ state: 'visible' });
}

async function record(browser, config, dir, run_id) {
  const artifacts = [];
  const viewport = { width: 1440, height: 900 };
  const ctx = await browser.newContext({
    viewport, serviceWorkers: 'block', acceptDownloads: false,
    ...(config.video ? { recordVideo: { dir, size: viewport } } : {}),
  });
  const result = { ok: false, run_id, assertions: 0, artifacts };
  let position = 0;
  let page;
  const shot = async () => {
    const source = path.join(dir, 'step-' + position + '.png');
    const mask = ['input[type=password]', ...config.mask].map((s) => page.locator(s));
    await page.screenshot({ path: source, fullPage: true, mask });
    artifacts.push({ kind: 'screenshot', source });
  };
  try {
    ctx.setDefaultTimeout(8000);
    // Keep resources on the chosen origin, including redirect responses.
    await ctx.route('**/*', async (route) => {
      try {
        const request = route.request();
        if (new URL(request.url()).origin !== config.url.origin || request.headers().accept === 'text/event-stream') {
          return await route.abort();
        }
        const response = await route.fetch({ maxRedirects: 0, timeout: 8000 });
        if (response.status() >= 300 && response.status() < 400) return await route.abort();
        await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); }
    });
    await ctx.routeWebSocket('**/*', (socket) => socket.close());
    if (config.traceOnFailure) await ctx.tracing.start({ screenshots: true, snapshots: true });
    page = await ctx.newPage();
    const response = await page.goto(config.url.href, { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw new Error();
    for (const step of config.steps) {
      position++;
      await runStep(page, step, shot);
      if (['visible', 'text'].includes(step.action)) result.assertions++;
    }
    if (config.steps.at(-1).action !== 'screenshot') await shot();
    result.ok = true;
  } catch (error) {
    // Playwright's raw errors can include the field value or the page's private text.
    result.error = position ? 'Capture failed at step ' + position : 'Capture could not load the local page';
    if (/ffmpeg/i.test(error.message)) result.error = 'Install ffmpeg with npx playwright install ffmpeg in this environment.';
    if (page && !page.isClosed()) await shot().catch(() => {});
  } finally {
    if (config.traceOnFailure) {
      const source = path.join(dir, 'trace.zip');
      if (result.ok) await ctx.tracing.stop();
      else {
        await ctx.tracing.stop({ path: source });
        artifacts.push({ kind: 'trace', source });
      }
    }
    const video = page?.video();
    await ctx.close();
    if (video) artifacts.push({ kind: 'video', source: await video.path() });
  }
  return result;
}

export async function capture(pluginRoot, args) {
  const [runId, file] = args;
  const parts = runId?.split('/');
  if (args.length !== 2 || parts?.length !== 2) throw new Error('Usage: agentflow capture <run_id> <scenario.json>');
  const home = agentflowHome(process.env);
  const run = new RunStore(path.join(home, 'runs')).get(...parts);
  if (run?.status !== 'running') throw new Error('Capture requires an active Agent Flow run.');
  const config = readScenario(file);
  const pkg = resolvePlaywright(pluginRoot);
  if (!pkg) throw new Error(playwrightDoctor(pluginRoot));
  const { chromium } = pkg.load(pkg.entry);
  const fallback = systemBrowser()?.[1];
  const executablePath = fs.existsSync(chromium.executablePath()) ? chromium.executablePath() : fallback;
  const parent = folder(home, ['staging', ...parts], true);
  const dir = fs.mkdtempSync(path.join(parent, 'capture-'));
  const browser = await chromium.launch({ executablePath });
  try {
    const result = await record(browser, config, dir, runId);
    const source = path.join(dir, 'assertion.json');
    fs.writeFileSync(source, JSON.stringify({ expected: true, actual: result.ok, assertions: result.assertions }), {mode:0o600});
    result.artifacts.push({kind:'test', source});
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
    return result;
  } finally { await browser.close(); }
}
