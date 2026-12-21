import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../atomic.js';
import { archiveSettings, folder, readManifest } from './storage.js';
import { sanitize } from './evidence.js';
import { renderMarkdown, renderReport } from './report.js';
import { retrospective } from '../retrospective/analyze.js';

export { registerEvidence, verifyEvidence } from './evidence.js';
export { retrospective };

function toFeature(run) {
  const { project, id, title, task, status, tool, createdAt, finishedAt, summary, pr, goal, goalHistory,
    unfixed = [], evidence = [], agents = [], steps = [] } = run;
  const files = new Set(steps.flatMap((step) => (step.files ?? []).map((file) => file.path)));
  for (const agent of agents) for (const file of agent.files ?? []) files.add(file);
  return sanitize({
    format: 'agentflow-feature-v1', project, id, title, task, status, tool, createdAt, finishedAt, summary,
    publish: run.publish, pr, goal, goalHistory, unfixed, agents, evidence, iteration: run.iteration, memoryChanges: run.memoryChanges, openIds: run.memory?.openIds, files: [...files], passes: run.passes ?? [],
    steps: steps.map(({ id, title, status, iteration, summary, vars }) => ({
      id, title, status, iteration, summary, testResult: vars?.['tests.result'],
    })),
    retrospective: run.retrospective ?? retrospective(run),
  });
}

export function finalizeReport(home, run) {
  const root = archiveSettings(home).features.directory;
  const dir = folder(root, [run.project, run.id], true);
  if (fs.existsSync(path.join(dir, 'feature.json'))) {
    const previous = readManifest(root, run.project, run.id);
    if (previous.createdAt !== run.createdAt) throw new Error('This archive belongs to another run.');
  }
  const feature = toFeature(run);
  const documents = {
    'index.html': renderReport(feature),
    'summary.md': renderMarkdown(feature),
    'retrospective.json': JSON.stringify(feature.retrospective, null, 2),
  };
  if (feature.goal) documents['goal.json'] = JSON.stringify(feature.goal, null, 2);
  let bytes = feature.evidence.reduce((sum, item) => sum + (Number.isSafeInteger(item.sizeBytes) ? item.sizeBytes : 0), 0);
  for (const [file, text] of Object.entries(documents)) {
    writeFileAtomic(path.join(dir, file), text);
    bytes += Buffer.byteLength(text);
  }
  // The manifest is the commit marker. Ignore partially written reports in the index.
  let manifest = JSON.stringify(feature, null, 2);
  while (feature.sizeBytes !== bytes + Buffer.byteLength(manifest)) {
    feature.sizeBytes = bytes + Buffer.byteLength(manifest);
    manifest = JSON.stringify(feature, null, 2);
  }
  writeFileAtomic(path.join(dir, 'feature.json'), manifest);
  return path.join(dir, 'index.html');
}
