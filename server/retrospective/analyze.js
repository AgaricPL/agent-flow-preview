import { stepTotals } from '../runs/segments.js';

const seconds = (from, to) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000) || 0;
const sum = (rows, key) => rows.reduce((n, row) => n + (row[key] ?? 0), 0);
const round = (n) => Math.round(n * 10) / 10;

function repeats(operations) {
  const counts = new Map();
  for (const command of operations.filter(Boolean)) counts.set(command, (counts.get(command) ?? 0) + 1);
  return [...counts].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]);
}

export function retrospective(run) {
  const { steps = [], agents = [] } = run;
  const totals = steps.map(stepTotals);
  const approvals = steps.flatMap((step) => step.approvals || []);
  const commands = steps.flatMap((step) => step.commands || []);
  const repeated = repeats(commands);
  const repeatedApprovals = repeats(approvals.map((a) => a.command));
  const metrics = {
    totalSeconds: round(seconds(run.createdAt, run.finishedAt ?? run.updatedAt)),
    activeSeconds: round(sum(totals, 'agent')),
    waitingSeconds: round(sum(totals, 'waiting_answer') + sum(totals, 'waiting_approval')),
    idleSeconds: round(sum(totals, 'idle')),
    approvalSeconds: round(sum(totals, 'waiting_approval')),
    agentSeconds: round(agents.reduce((n, a) => n + seconds(a.startedAt, a.endedAt), 0)),
    agents: agents.filter((a) => a.startedAt).length,
    approvals: approvals.length,
    commands: commands.length,
    repeatedCommands: repeated.reduce((n, [, count]) => n + count - 1, 0),
    fixes: steps.filter((s) => s.id === 'fix' && s.status !== 'skipped').length,
    failures: steps.filter((s) => s.status === 'failed' || s.vars?.['tests.result'] === 'fail').length,
  };
  // Only expose measured totals. Partial subagent usage is not the cost of the run.
  for (const key of ['tokens', 'cost']) if (Number.isFinite(run[key])) metrics[key] = run[key];
  const recommendations = [];
  if (repeatedApprovals.length) {
    recommendations.push('Review the recurring approvals below. Only allow a trusted, narrowly scoped command after checking its arguments and side effects.');
  }
  if (repeated.length) {
    recommendations.push('Before repeating a command, check if its inputs changed. Reuse earlier results only when the project permits it.');
  }
  if (metrics.failures) recommendations.push('Add a focused regression check for the first failure before running the full suite.');
  if (run.unfixed?.length) recommendations.push('Resolve the open issues listed in this report before publishing the next revision.');
  // Include command names only. Arguments may contain credentials, paths or private data.
  const describe = ([command, count]) => ({ name: /^[\w.-]+(?=\s|$)/.exec(command)?.[0] ?? 'command', count });
  return { metrics, recommendations, repeatedApprovals: repeatedApprovals.map(describe), repeatedCommands: repeated.map(describe) };
}
