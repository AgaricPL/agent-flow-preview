// Flow navigator: pure functions that decide which stage comes next.
// Never mutates the flow or state it is given.

const MAX_HOPS = 50;
const OPS = ['is', 'not', 'lt', 'lte', 'gt', 'gte', 'in'];

const compare = {
  is: (v, o) => v === o,
  not: (v, o) => v !== o,
  lt: (v, o) => typeof v === 'number' && v < o,
  lte: (v, o) => typeof v === 'number' && v <= o,
  gt: (v, o) => typeof v === 'number' && v > o,
  gte: (v, o) => typeof v === 'number' && v >= o,
  in: (v, o) => Array.isArray(o) && o.includes(v),
};

const guardEnd = () => ({ kind: 'end', step: 'loop_guard', title: 'Flow loop guard', notify: true });

function pickTier(step, attempt) {
  if (Array.isArray(step.escalate) && step.escalate.length) {
    return step.escalate[Math.min(attempt - 1, step.escalate.length - 1)];
  }
  return step.tier ?? 'inherit';
}

function stageDirective(id, step, attempt) {
  const tier = pickTier(step, attempt);
  const d = {
    kind: 'stage',
    step: id,
    title: step.title,
    tier,
    subagent: step.agent && tier !== 'inherit' ? `agentflow-${tier}` : null,
    attempt,
  };
  if (step.effort !== undefined) d.effort = step.effort;
  if (step.skill !== undefined) d.skill = step.skill;
  if (step.instructions !== undefined) d.instructions = step.instructions;
  return d;
}

function gateValue(name, state, ctx) {
  if (name === 'attempt') return ctx.attemptOf;
  if (name === 'stage.duration') return ctx.duration;
  return state.vars[name];
}

// Walk from `id` through disabled stages and gates until a stage or end.
function resolve(flow, id, inState, ctx) {
  let state = { ...inState, vars: { ...inState.vars }, attempts: { ...inState.attempts } };
  const gateDecisions = [];
  let hops = 0;
  for (;;) {
    const step = flow.steps[id];
    if (!step || ++hops > MAX_HOPS) {
      return { directive: guardEnd(), state: { ...state, current: null }, gateDecisions };
    }
    if (step.type === 'end') {
      return {
        directive: { kind: 'end', step: id, title: step.title, notify: step.notify === true },
        state: { ...state, current: null },
        gateDecisions,
      };
    }
    if (step.type === 'gate') {
      const op = OPS.find((o) => o in step.when);
      const operand = step.when[op];
      const value = gateValue(step.when.var, state, { ...ctx, attemptOf: state.attempts[step.yes] ?? 0 });
      const yes = Boolean(compare[op](value, operand));
      gateDecisions.push({ gate: id, var: step.when.var, value, op, operand, result: yes ? 'yes' : 'no' });
      if (yes && step.reset_attempts === true) state.attempts = {};
      id = yes ? step.yes : step.no;
      continue;
    }
    if (step.enabled === false) {
      id = step.next;
      continue;
    }
    const attempt = (state.attempts[id] ?? 0) + 1;
    state.attempts[id] = attempt;
    state.current = id;
    return { directive: stageDirective(id, step, attempt), state, gateDecisions };
  }
}

export function initialState(flow) {
  const { state } = resolve(flow, flow.start, { current: null, vars: {}, attempts: {} }, {});
  return state;
}

export function firstStage(flow) {
  return resolve(flow, flow.start, { current: null, vars: {}, attempts: {} }, {}).directive;
}

// Start the flow again at `id` (a new iteration): attempts and gate vars
// reset, so no gate passes on the previous iteration's results.
export function restartAt(flow, state, id) {
  return resolve(flow, id, { ...state, vars: {}, attempts: {} }, {});
}

// Enabled stages on the shortest path from `from` to an end that does not
// notify (the normal finish), `from` included. Empty when no such path exists.
export function remainingStages(flow, from, { includeDisabled = false } = {}) {
  const steps = flow?.steps ?? {};
  if (!steps[from]) return [];
  const prev = new Map([[from, null]]);
  const queue = [from];
  let goal = null;
  while (queue.length && !goal) {
    const id = queue.shift();
    const s = steps[id];
    if (s.type === 'end') { if (s.notify !== true) goal = id; continue; }
    for (const n of s.type === 'gate' ? [s.yes, s.no] : [s.next]) {
      if (steps[n] && !prev.has(n)) { prev.set(n, id); queue.push(n); }
    }
  }
  if (!goal) return [];
  const path = [];
  for (let id = goal; id !== null; id = prev.get(id)) path.unshift(id);
  return path.filter((id) => steps[id].type === 'stage' && (includeDisabled || steps[id].enabled !== false));
}

export function nextStage(flow, state, report) {
  const vars = { ...state.vars, ...(report.vars ?? {}) };
  const reported = flow.steps[report.step];
  const deviation = report.step !== state.current ? { expected: state.current, reported: report.step } : undefined;

  if (report.status === 'failed' && !report.vars && reported?.next) {
    const nxt = flow.steps[reported.next];
    if (nxt?.type === 'gate' && nxt.when.var === 'tests.result') vars['tests.result'] = 'fail';
  }

  const base = { ...state, vars, attempts: { ...state.attempts } };
  const out = reported
    ? resolve(flow, reported.next, base, { duration: report.durationSeconds })
    : { directive: guardEnd(), state: { ...base, current: null }, gateDecisions: [] };
  return deviation ? { ...out, deviation } : out;
}
