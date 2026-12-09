// `idle`: a long gap between two tool calls (the agent waited for the user).
const KINDS = ['agent', 'waiting_answer', 'waiting_approval', 'idle'];
const nowIso = () => new Date().toISOString();

export function endOpenSegment(step, at = nowIso()) {
  const open = (step.segments || []).find((s) => !s.endedAt);
  if (open) open.endedAt = at;
}

export function startSegment(step, kind, detail, at = nowIso()) {
  if (!KINDS.includes(kind)) throw new Error(`invalid segment kind: ${kind}`);
  if (!step.segments) step.segments = [];
  endOpenSegment(step, at);
  const seg = { kind, startedAt: at };
  if (detail !== undefined) seg.detail = detail;
  step.segments.push(seg);
  return seg;
}

const round1 = (n) => Math.round(n * 10) / 10;

export function stepTotals(step) {
  const sums = { agent: 0, waiting_answer: 0, waiting_approval: 0, idle: 0 };
  for (const s of step.segments || []) {
    if (!s.endedAt || !(s.kind in sums)) continue;
    sums[s.kind] += (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000;
  }
  const out = {
    agent: round1(sums.agent),
    waiting_answer: round1(sums.waiting_answer),
    waiting_approval: round1(sums.waiting_approval),
    idle: round1(sums.idle),
  };
  out.total = round1(sums.agent + sums.waiting_answer + sums.waiting_approval + sums.idle);
  return out;
}
