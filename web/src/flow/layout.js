// ELK layered layout, left to right. Returns nodes with positions set.
// elkjs is large; load it on first layout so it ships as its own chunk.
let elkPromise = null;
const getElk = () => {
  elkPromise ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default());
  return elkPromise;
};

export const NODE_SIZE = {
  stage: { width: 220, height: 92 },
  gate: { width: 132, height: 92 },
  end: { width: 168, height: 48 },
};

const OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.spacing.nodeNodeBetweenLayers': '56',
  'elk.spacing.nodeNode': '36',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
};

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
  return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position, ...NODE_SIZE[n.type] }));
}

// Layout depends only on the flow's shape, not on run progress.
export function shapeKey(nodes, edges) {
  return nodes.map((n) => `${n.id}:${n.type}`).join('|') + '#' + edges.map((e) => e.id).join('|');
}
