// ELK layered layout, left to right. Returns nodes with positions and the
// orthogonal bend points for each edge.
// elkjs is large; load it on first layout so it ships as its own chunk.
let elkPromise = null;
const getElk = () => {
  elkPromise ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default());
  return elkPromise;
};

export const NODE_SIZE = {
  agent: { width: 220, height: 92 },
  stage: { width: 220, height: 92 },
  gate: { width: 120, height: 120 },
  end: { width: 220, height: 100 },
};

const OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.spacing.nodeNodeBetweenLayers': '80',
  'elk.spacing.nodeNode': '56',
  'elk.spacing.edgeNode': '28',
  'elk.spacing.edgeEdge': '24',
  'elk.layered.spacing.edgeNodeBetweenLayers': '28',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '18',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
};

function routePoints(edge) {
  const pts = [];
  for (const section of edge.sections ?? []) {
    if (section.startPoint) pts.push(section.startPoint);
    for (const bend of section.bendPoints ?? []) pts.push(bend);
    if (section.endPoint) pts.push(section.endPoint);
  }
  return pts;
}

export async function layout(nodes, edges) {
  const graph = {
    id: 'root',
    layoutOptions: OPTIONS,
    children: nodes.map((n) => ({ id: n.id, ...NODE_SIZE[n.type] })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  };
  const elk = await getElk();
  const res = await elk.layout(graph);
  const pos = new Map(res.children.map((c) => [c.id, { x: c.x, y: c.y }]));
  const routes = new Map((res.edges ?? []).map((e) => [e.id, routePoints(e)]));
  return {
    nodes: nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position, ...NODE_SIZE[n.type] })),
    routes,
  };
}

// Layout depends only on the flow's shape, not on run progress.
export function shapeKey(nodes, edges) {
  return nodes.map((n) => `${n.id}:${n.type}`).join('|') + '#' + edges.map((e) => e.id).join('|');
}
