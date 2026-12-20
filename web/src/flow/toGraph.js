// Turn a Run into React Flow nodes and edges. Pure, framework-free ESM so it
// can be tested with node:test. Positions are filled in later by layout.js.

import { withAgents } from './agents.js';

const round1 = (n) => Math.round(n * 10) / 10;
const KINDS = ['agent', 'waiting_answer', 'waiting_approval', 'idle'];

// Sum time segments of one or more step entries. Open segments count up to
// `now` when it is given, otherwise they are ignored.
export function sumTotals(entries, now) {
  const sums = { agent: 0, waiting_answer: 0, waiting_approval: 0, idle: 0 };
  for (const e of entries) {
    for (const s of e.segments || []) {
      if (!KINDS.includes(s.kind)) continue;
      const start = Date.parse(s.startedAt);
      const end = s.endedAt ? Date.parse(s.endedAt) : now;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      sums[s.kind] += (end - start) / 1000;
    }
  }
  return {
    agent: round1(sums.agent),
    waiting_answer: round1(sums.waiting_answer),
    waiting_approval: round1(sums.waiting_approval),
    idle: round1(sums.idle),
    total: round1(sums.agent + sums.waiting_answer + sums.waiting_approval + sums.idle),
  };
}

function flowEdges(steps) {
  const edges = [];
  for (const [id, s] of Object.entries(steps)) {
    const add = (target, kind) => {
      if (!target || !steps[target]) return;
      edges.push({
        id: `${id}->${target}:${kind}`,
        source: id,
        target,
        label: kind === 'next' ? undefined : kind,
        data: { kind, taken: false, live: false },
      });
    };
    if (s.type === 'gate') { add(s.yes, 'yes'); add(s.no, 'no'); } else if (s.type !== 'end') add(s.next, 'next');
  }
  return edges;
}

// Edges walked from entry `from` to the step `to`: follow `next`, pass
// disabled stages, and choose gate branches by the decisions recorded on
// `from`. Returns null when `to` cannot be reached that way (a deviation).
function pathBetween(steps, from, to) {
  const decisions = [...(from.gateDecisions || [])];
  const out = [];
  let id = from.id;
  for (let hops = 0; hops < 60; hops++) {
    const s = steps[id];
    if (!s || s.type === 'end') return null;
    let next; let kind;
    if (s.type === 'gate') {
      const i = decisions.findIndex((d) => d.gate === id);
      if (i < 0) return null;
      kind = decisions.splice(i, 1)[0].result === 'yes' ? 'yes' : 'no';
      next = s[kind];
    } else {
      kind = 'next';
      next = s.next;
    }
    if (!next || !steps[next]) return null;
    out.push(`${id}->${next}:${kind}`);
    if (next === to) return out;
    const n = steps[next];
    if (n.type === 'stage' && n.enabled !== false) return null;
    id = next;
  }
  return null;
}

// Remove the hidden nodes and replace every edge chain that runs through them
// by one edge from the visible source to the first visible target. The new
// edge is taken when the whole chain was taken, live when any part was live,
// and lists the hidden steps it passes in data.via.
function hideNodes(nodes, edges, hidden) {
  if (!hidden.size) return { nodes, edges };
  const outOf = new Map();
  for (const e of edges) {
    if (!outOf.has(e.source)) outOf.set(e.source, []);
    outOf.get(e.source).push(e);
  }
  const out = new Map();
  for (const e of edges) {
    if (hidden.has(e.source)) continue;
    if (!hidden.has(e.target)) { out.set(e.id, e); continue; }
    const via = [];
    let taken = e.data.taken;
    let live = e.data.live;
    let cur = e;
    while (cur && hidden.has(cur.target) && !via.includes(cur.target) && via.length < 60) {
      via.push(cur.target);
      cur = (outOf.get(cur.target) || [])[0];
      if (cur) { taken = taken && cur.data.taken; live = live || cur.data.live; }
    }
    if (!cur || hidden.has(cur.target)) continue; // dead end or a loop of hidden stages
    const id = `${e.source}->${cur.target}:${e.data.kind}`;
    const prev = out.get(id);
    out.set(id, {
      ...e,
      id,
      target: cur.target,
      data: {
        kind: e.data.kind,
        taken: Boolean(taken || prev?.data.taken),
        live: Boolean(live || prev?.data.live),
        via,
      },
    });
  }
  return { nodes: nodes.filter((n) => !hidden.has(n.id)), edges: [...out.values()] };
}

export function toGraph(run, { now, hideDisabled = false, expandAgents = true } = {}) {
  const steps = run?.flowSnapshot?.steps;
  if (!steps || typeof steps !== 'object') return { nodes: [], edges: [] };
  const entries = Array.isArray(run.steps) ? run.steps : [];
  const running = run.status === 'running';

  const byId = new Map();
  for (const e of entries) {
    if (!byId.has(e.id)) byId.set(e.id, []);
    byId.get(e.id).push(e);
  }

  const lastDecision = new Map();
  for (const e of entries) for (const d of e.gateDecisions || []) lastDecision.set(d.gate, d.result);

  const nodes = Object.entries(steps).map(([id, s]) => {
    const list = byId.get(id) || [];
    const latest = list[list.length - 1];
    const totals = sumTotals(list, now);
    const type = s.type === 'gate' || s.type === 'end' ? s.type : 'stage';
    const data = {
      title: s.title ?? id,
      status: latest?.status ?? (type === 'gate' && lastDecision.has(id) ? 'done' : 'pending'),
      durationSeconds: totals.total,
      totals,
      tier: latest?.tier ?? s.tier ?? (type === 'stage' ? 'inherit' : undefined),
      model: latest ? (latest.modelUsed ?? latest.modelConfigured ?? null) : null,
      attempt: latest?.attempt ?? 0,
      entries: list.length,
      disabled: type === 'stage' && s.enabled === false,
      active: running && run.currentStep === id,
    };
    if (type === 'gate') data.decision = lastDecision.get(id) ?? null;
    if (type === 'end' && data.status !== 'pending') data.summary = run.summary || latest?.summary || null;
    return { id, type, position: { x: 0, y: 0 }, data };
  });

  const edges = flowEdges(steps);
  const index = new Map(edges.map((e) => [e.id, e]));
  let lastPath = null;
  for (let i = 1; i < entries.length; i++) {
    if (entries[i - 1].status === 'unreported') continue; // never left an unreported stage
    const p = pathBetween(steps, entries[i - 1], entries[i].id);
    lastPath = p;
    for (const eid of p || []) index.get(eid).data.taken = true;
  }
  const last = entries[entries.length - 1];
  if (running && last && last.id === run.currentStep && lastPath?.length) {
    index.get(lastPath[lastPath.length - 1]).data.live = true;
  }
  // Disabled stages that never ran are hidden; edges are re-wired around them.
  const hidden = new Set(nodes.filter((n) => hideDisabled && n.data.disabled && n.data.entries === 0).map((n) => n.id));
  return withAgents(hideNodes(nodes, edges, hidden), run.agents, now, expandAgents);
}
