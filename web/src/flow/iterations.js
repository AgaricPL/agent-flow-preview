// Iterations: one run repeating the flow for several branches/PRs. Pure ESM,
// tested with node:test.
import { sumTotals } from './toGraph.js';

const PR_URL = /https?:\/\/[^\s)"'<>]+\/(?:pull|pulls|merge_requests)\/\d+/;

export function iterationsOf(run, now) {
  const entries = Array.isArray(run?.steps) ? run.steps : [];
  return (run?.iterations || []).map(({ name, branch }) => {
    const list = entries.filter((e) => e.iteration === name);
    const last = list[list.length - 1];
    const tested = [...list].reverse().find((e) => e.vars && 'tests.result' in e.vars);
    const pr = [...list].reverse().map((e) => PR_URL.exec(e.summary || '')?.[0]).find(Boolean);
    return {
      name,
      branch: branch ?? null,
      status: last?.status ?? 'pending',
      totals: sumTotals(list, now),
      tests: tested ? tested.vars['tests.result'] : null,
      pr: pr ?? null,
      current: run.status === 'running' && run.iteration === name,
    };
  });
}

// The run as seen by one iteration: shared stages (no iteration) plus its own.
export function runForIteration(run, name) {
  if (!name || !run) return run;
  return {
    ...run,
    steps: (run.steps || []).filter((e) => !e.iteration || e.iteration === name),
    currentStep: run.iteration === name ? run.currentStep : null,
  };
}
