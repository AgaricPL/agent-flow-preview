import { z } from 'zod';
import { redact } from '../redact.js';
import { registerEvidence, verifyEvidence } from '../features/index.js';

export const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
const text = z.string().trim().min(1).max(2000).transform(redact);
export const kinds = z.enum(['screenshot', 'video', 'test', 'api', 'measurement', 'trace']);
export const goalFields = {
  title: text,
  criteria: z.array(z.object({ id: key, description: text, verification: kinds.exclude(['trace']), newPage: z.boolean().optional(), regression: z.boolean().optional(), baselineReason: text.optional() })).min(1).max(100),
  reason: text.optional(),
};
export const evidenceFields = { id: key, criterionId: key, kind: kinds, phase: z.enum(['before','after']).optional(), label: text, source: z.string().min(1).max(4096) };
export const agentEvents = ['agent_planned','agent_started','agent_progress','agent_waiting','agent_completed','agent_failed','agent_cancelled'];
const agentFields = z.object({
  id: key, parentId: key.optional(), role: text.optional(), task: text.optional(), step: key.optional(),
  dependsOn: z.array(key).max(100).default([]), summary: text.optional(), model: text.optional(),
  files: z.array(text).max(1000).optional(), tokens: z.number().int().nonnegative().optional(), cost: z.number().nonnegative().optional(),
});
export class WorkflowError extends Error {
  constructor(message) { super(message); this.code = 'workflow_blocked'; }
}

function requireState(ok, message) {
  if (!ok) throw new WorkflowError(message);
}

// Keep the saved snapshot for old clients. Compose the extra v2 checks before the engine starts.
export function guardedFlow(flow, publish) {
  const next = structuredClone(flow);
  const s = next.steps;
  s.git_check = { type: 'stage', title: 'Git Check', instructions: 'Run agentflow git check. Stop on any refusal.', next: flow.start };
  next.start = 'git_check';
  for (const id of ['plan','impl','verify','review','fix','tests_ok','retries_left','summary']) {
    requireState(s[id] && s[id].enabled !== false, 'Missing required stage: ' + id);
  }
  s.goal = { type: 'stage', title: 'Goal', instructions: 'Define measurable criteria with flow_goal.', next: 'plan' };
  if (s.gather?.next === 'plan') s.gather.next = 'goal';
  else if (flow.start === 'plan') s.git_check.next = 'goal';
  else throw new WorkflowError('The flow must lead from Context to Plan');
  s.tests_ok.yes = 'evidence';
  delete s.tests_ok.reset_attempts;
  s.evidence = { type: 'stage', title: 'Evidence', instructions: 'Use flow_evidence for each criterion.', next: 'evidence_ok' };
  s.evidence_ok = { type: 'gate', title: 'Evidence verified?', when: { var: 'evidence.result', is: 'pass' }, yes: 'review', no: 'retries_left' };
  s.review_ok = { type: 'gate', title: 'Review passed?', when: { var: 'review.result', is: 'pass' }, yes: s.review.next, no: 'retries_left' };
  s.review.next = 'review_ok';
  s.summary.title = 'Prepare summary';
  if (!publish) for (const id of ['commit','pull_request']) if (s[id]) s[id].enabled = false;
  return next;
}

export function defineGoal(run, { title, criteria, reason }, at) {
  requireState(['goal','plan','impl','fix'].includes(run.currentStep), 'Define goals before verification');
  requireState(new Set(criteria.map(c => c.id)).size === criteria.length, 'Duplicate criterion');
  if (run.goal) {
    requireState(reason, 'A revised goal needs a reason');
    (run.goalHistory ??= []).push({ at, reason, goal: run.goal });
  }
  run.goal = { title, criteria: criteria.map(c => ({ ...c, status: 'pending', evidence: [] })) };
}

export function addEvidence(home, run, input, at) {
  const c = run.goal?.criteria.find(c => c.id === input.criterionId);
  requireState(c, 'Unknown criterion');
  requireState(['impl','verify','evidence','fix'].includes(run.currentStep), 'Evidence cannot be added here');
  const before = input.phase === 'before';
  if (before) {
    requireState(run.currentStep === 'impl' && !run.engine.attempts.verify && !c.newPage, 'Capture baseline during initial implementation');
  } else if (input.phase === 'after') requireState(run.currentStep === 'evidence', 'Capture after verification');
  if (input.kind === 'screenshot') requireState(input.phase, 'Specify before or after for screenshots');
  const item = { ...registerEvidence(home, run, input), phase: input.phase };
  (run.evidence ??= []).push({ ...item, at, iteration: run.iteration, attempt: run.engine.attempts.verify ?? 0 });
  c.evidence.push(item.id);
  if (run.currentStep === 'evidence') c.status = proofStatus(run, c);
  return item;
}

function proofStatus(run, c) {
  const ids = new Set(c.evidence);
  const relevant = (run.evidence ?? []).filter(e => ids.has(e.id) && e.criterionId === c.id);
  const current = relevant.filter(e => e.attempt === run.engine.attempts.verify && e.phase !== 'before');
  const visual = ['screenshot','video'].includes(c.verification);
  const checks = current.filter(e => e.assertion && (visual || e.kind === c.verification));
  if (checks.some(e => !e.assertion.passed)) return 'failed';
  if (!checks.length || !current.some(e => e.kind === c.verification)) return 'pending';
  if (c.regression && !c.baselineReason && !relevant.some(e => e.phase === 'before' &&
      e.assertion?.passed === false && checks.some(check => check.kind === e.kind &&
        check.assertion.expected === e.assertion.expected))) return 'pending';
  if (c.verification === 'screenshot' && !c.newPage && !c.baselineReason &&
      !relevant.some(e => e.kind === 'screenshot' && e.phase === 'before')) return 'pending';
  return 'passed';
}

function invalidate(run, keepBaseline = false) {
  const before = new Set((run.evidence ?? []).filter(e => e.phase === 'before').map(e => e.id));
  for (const c of run.goal?.criteria ?? []) {
    c.evidence = keepBaseline ? c.evidence.filter(id => before.has(id)) : [];
    c.status = 'pending';
  }
  delete run.verifiedTree;
  delete run.pr;
}

export function resetIteration(run) {
  (run.passes ??= []).push({ iteration: run.iteration, goal: structuredClone(run.goal), pr: run.pr });
  invalidate(run);
}

export function checkProof(home, run) {
  requireState(run.goal?.criteria?.length && run.goal.criteria.every(c => c.status === 'passed' &&
    proofStatus(run, c) === 'passed'),
  'Every criterion needs matching evidence');
  try { verifyEvidence(home, run); } catch (e) { throw new WorkflowError(e.message); }
}

const active = a => ['running','waiting'].includes(a.status);
export function trackAgent(run, type, raw, at) {
  const parsed = agentFields.safeParse(raw);
  requireState(parsed.success, 'Invalid agent event');
  const data = parsed.data;
  const list = run.agents ??= [];
  let agent = list.find(a => a.id === data.id);
  if (!agent) {
    requireState(['agent_planned','agent_started'].includes(type) && data.role && data.task, 'New agent needs role and task');
    const step = data.step ?? run.currentStep;
    requireState(run.flowSnapshot.steps[step]?.type === 'stage', 'Unknown agent stage');
    for (const id of [...data.dependsOn, data.parentId].filter(Boolean)) requireState(list.some(a => a.id === id), 'Unknown agent dependency');
    agent = { ...data, status: 'planned', step, iteration: run.iteration };
    list.push(agent);
  } else requireState(type !== 'agent_planned' && (active(agent) || agent.status === 'planned'), 'Agent already reported');
  if (type === 'agent_started') {
    requireState(agent.step === run.currentStep && agent.status !== 'running', 'Start the agent at its assigned stage');
    requireState(agent.dependsOn.every(id => list.some(a => a.id === id && a.status === 'completed')), 'Dependency pending');
    requireState(list.filter(a => a.status === 'running').length < (run.maxParallel ?? 3), 'Parallel limit reached');
    agent.startedAt ??= at;
    agent.iteration = run.iteration;
    agent.attempt = run.engine.attempts[agent.step];
  } else if (!['agent_planned','agent_cancelled'].includes(type)) requireState(active(agent), 'Agent has not started');
  for (const k of ['summary','files','model','tokens','cost']) if (data[k] !== undefined) agent[k] = data[k];
  if (type !== 'agent_progress') agent.status = type === 'agent_started' ? 'running' : type.slice(6);
  if (['completed','cancelled','failed'].includes(agent.status)) agent.endedAt = at;
  return agent;
}

export function checkDelivery(home, run, requirePr = true) {
  checkProof(home, run);
  const latest = id => run.steps.findLast(s => s.id === id && (!run.iteration || s.iteration === run.iteration));
  requireState(latest('verify')?.vars?.['tests.result'] === 'pass' && latest('review')?.status === 'done', 'Tests and review required');
  requireState(!run.agents?.some(a => active(a) || a.status === 'planned'), 'Agents still pending');
  if (requirePr && run.publish) requireState(run.pr?.url && run.pr?.sha, 'Confirmed PR required');
}

export function validateStep(home, run, input) {
  const { step, status } = input;
  requireState(step === run.currentStep && status !== 'skipped', 'Report the current required stage: ' + run.currentStep);
  requireState(!run.agents?.some(a => a.step === step && (active(a) || a.status === 'planned')), 'Finish or cancel pending agents');
  if (!['verify','evidence','review'].includes(step)) requireState(status === 'done', 'Finish failed or aborted instead');
  if (step === 'git_check') requireState(input.vars?.['git.ready'] === true, 'Git Check did not confirm ready');
  if (step === 'goal') requireState(run.goal, 'Call flow_goal first');
  if (step === 'verify') {
    requireState(['pass','fail'].includes(input.vars?.['tests.result']), 'Report tests.result');
    if (status === 'failed') input.vars['tests.result'] = 'fail';
  }
  if (step === 'evidence' || step === 'review') {
    if (status === 'done') checkProof(home, run);
    input.vars = { ...input.vars, [step + '.result']: status === 'done' ? 'pass' : 'fail' };
  }
  if (step === 'fix') invalidate(run, true);
  if (step === 'summary' || step === 'commit') checkDelivery(home, run, false);
  if (step === 'pull_request') checkDelivery(home, run);
}
