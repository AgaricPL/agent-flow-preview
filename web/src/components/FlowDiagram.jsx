import { useEffect, useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType } from '@xyflow/react';
import { toGraph } from '../flow/toGraph.js';
import { layout, shapeKey } from '../flow/layout.js';
import StageNode from './StageNode.jsx';
import GateNode from './GateNode.jsx';
import EndNode from './EndNode.jsx';

const nodeTypes = { stage: StageNode, gate: GateNode, end: EndNode };

export default function FlowDiagram({ run, now, selectedStep, onSelect }) {
  const graph = useMemo(() => toGraph(run, { now }), [run, now]);
  const key = useMemo(() => shapeKey(graph.nodes, graph.edges), [graph]);
  const [laid, setLaid] = useState(null);

  useEffect(() => {
    let alive = true;
    layout(graph.nodes, graph.edges)
      .then((nodes) => { if (alive) setLaid({ key, pos: new Map(nodes.map((n) => [n.id, n])) }); })
      .catch(() => { if (alive) setLaid({ key, pos: new Map() }); });
    return () => { alive = false; };
    // Re-layout only when the flow's shape changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const nodes = useMemo(() => {
    if (!laid || laid.key !== key) return null;
    return graph.nodes.map((n, i) => {
      const p = laid.pos.get(n.id);
      return {
        ...n,
        position: p?.position ?? { x: i * 240, y: 0 },
        width: p?.width, height: p?.height,
        selected: n.id === selectedStep,
        draggable: false,
        connectable: false,
      };
    });
  }, [graph, laid, key, selectedStep]);

  const edges = useMemo(() => graph.edges.map((e) => ({
    ...e,
    type: 'smoothstep',
    className: [e.data.taken && 'is-taken', e.data.live && 'is-live'].filter(Boolean).join(' '),
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    labelBgPadding: [4, 2],
    labelBgBorderRadius: 4,
    selectable: false,
  })), [graph]);

  if (!nodes) return <div className="diagram-empty muted">Laying out…</div>;
  return (
    <ReactFlow
      key={key}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.15 }}
      minZoom={0.2}
      maxZoom={1.75}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable
      onNodeClick={(_, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
    >
      <Background gap={20} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
