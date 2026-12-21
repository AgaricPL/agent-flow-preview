import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, playwrightDoctor } from '../cli/playwright.js';
import { RunStore } from '../server/runs/store.js';
import { registerEvidence, verifyEvidence } from '../server/features/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-capture-'));
process.env.AGENTFLOW_HOME = home;
const run = new RunStore(path.join(home, 'runs')).create({
  skill: 'agent-flow-preview', tool: 'other', title: 'Search', projectDir: home,
});
const id = run.project + '/' + run.id;
const scenario = path.join(home, 'search.json');

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><html lang="en"><title>Orders</title><style>
    body{font:22px system-ui;margin:60px auto;max-width:760px;background:#eef3f8;color:#11243a}
    input,button{padding:10px;font:inherit;border:1px solid #aac;border-radius:8px}button{background:#173ea4;color:white}
    </style><main><h1>Find an order</h1><input aria-label="Order number">
    <button onclick="document.querySelector('p').textContent = 'Order ' + document.querySelector('input').value">Search</button>
    <p>All orders</p></main></html>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const url = 'http://127.0.0.1:' + server.address().port;
  const steps = [
    { action: 'visible', selector: 'button' },
    { action: 'fill', selector: 'input', value: '252' },
    { action: 'click', selector: 'button' },
    { action: 'text', selector: 'p', value: 'Order 252' },
  ];
  const invoke = async (extra) => {
    fs.writeFileSync(scenario, JSON.stringify({ url, steps, ...extra }));
    return capture(root, [id, scenario]);
  };
  console.log(playwrightDoctor(root));
  await assert.rejects(invoke({ url: 'https://example.org' }), /localhost/);
  await assert.rejects(invoke({ steps: steps.slice(0, 3) }), /assertion/);
  await assert.rejects(invoke({ video: true, mask: ['input'] }), /testData/);
  const masked = await invoke({ mask: ['input'] });
  assert.equal(masked.ok, true, masked.error);
  assert.equal(masked.assertions, 2);
  assert.equal(masked.artifacts.length, 2);
  const recorded = await invoke({ testData: true, video: true, traceOnFailure: true });
  assert.equal(recorded.ok, true, recorded.error);
  assert.deepEqual(recorded.artifacts.map((a) => a.kind), ['screenshot', 'video', 'test']);
  const failed = await invoke({ testData: true, traceOnFailure: true, steps: [{ action: 'visible', selector: 'invalid[' }] });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.artifacts.map((a) => a.kind), ['screenshot', 'trace', 'test']);
  run.evidence = [...masked.artifacts, ...recorded.artifacts, ...failed.artifacts].map((artifact, i) =>
    registerEvidence(home, run, { ...artifact, id: 'item' + i, label: artifact.kind, criterionId: 'find' }));
  assert.deepEqual(run.evidence.filter(e => e.assertion).map(e => e.assertion.passed), [true,true,false]);
  verifyEvidence(home, run);
  console.log('Capture smoke passed. Artifacts in ' + home);
} finally { server.close(); }
