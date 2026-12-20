// Subagents annotate an existing stage. Their overlapping durations never
// contribute to the elapsed time calculated from stage segments.
export const agentNodeId = (id) => `agent:${id}`;

export function agentSeconds(agent, now) {
  const start = Date.parse(agent.startedAt);
  const end = agent.endedAt ? Date.parse(agent.endedAt) : now;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 1000 : null;
}

export function agentTimeline(agents, now) {
  const rows = agents.map(agent => ({ agent, start: Date.parse(agent.startedAt), seconds: agentSeconds(agent, now) }))
    .filter(row => row.seconds != null)
    .sort((a, b) => a.start - b.start);
  if (!rows.length) return null;
  const origin = rows[0].start;
  const elapsed = Math.max(...rows.map(row => (row.start - origin) / 1000 + row.seconds));
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  return {
    elapsed, total, rows: rows.map(row => ({
      ...row,
      offset: elapsed ? (row.start - origin) / 1000 / elapsed * 100 : 0,
      width: elapsed ? row.seconds / elapsed * 100 : 0,
    })),
  };
}

function agentEdge(source, target, taken, live = false) {
  return {
    id: `${source}->${target}:agent`, source, target,
    data: { kind: 'agent', taken, live },
  };
}

export function withAgents(graph, agents, now, expanded) {
  if (!agents?.length) return graph;
  const groups = new Map();
  for (const agent of agents) {
    if (!groups.has(agent.step)) groups.set(agent.step, []);
    groups.get(agent.step).push(agent);
  }
  const nodes = [];
  let edges = graph.edges;
  for (const stage of graph.nodes) {
    const group = groups.get(stage.id);
    if (!group || stage.type !== 'stage') {
      nodes.push(stage);
      continue;
    }
    nodes.push({ ...stage, data: { ...stage.data, agents: group.length } });
    if (!expanded) continue;

    // Fork the stage into tasks, then rejoin the stage's outgoing path.
    // Cross-stage dependencies already have a path via the stage graph.
    const outgoing = edges.filter(e => e.source === stage.id);
    edges = edges.filter(e => e.source !== stage.id);
    const ids = new Set(group.map(a => a.id));
    const leaves = new Set(ids);
    for (const agent of group) {
      const id = agentNodeId(agent.id);
      const active = agent.status === 'running';
      nodes.push({
        id, type: 'agent', position: { x: 0, y: 0 },
        data: { agent, active, status: agent.status, duration: agentSeconds(agent, now) },
      });
      const dependencies = new Set([...(agent.dependsOn || []), agent.parentId].filter(item => item !== agent.id && ids.has(item)));
      const sources = dependencies.size ? [...dependencies].map(agentNodeId) : [stage.id];
      for (const dep of dependencies) leaves.delete(dep);
      for (const source of sources) edges.push(agentEdge(source, id, !!agent.startedAt, active));
    }
    for (const leaf of leaves) {
      for (const out of outgoing) edges.push(agentEdge(agentNodeId(leaf), out.target, out.data.taken, out.data.live));
    }
  }
  return { nodes, edges };
}
