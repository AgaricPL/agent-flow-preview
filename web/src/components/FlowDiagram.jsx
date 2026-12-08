import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType } from '@xyflow/react';
import { toGraph } from '../flow/toGraph.js';
import { layout, shapeKey } from '../flow/layout.js';
import { initialViewport } from '../flow/viewport.js';
import StageNode from './StageNode.jsx';
import GateNode from './GateNode.jsx';
import EndNode from './EndNode.jsx';
import RoutedEdge from './RoutedEdge.jsx';

const nodeTypes = { stage: StageNode, gate: GateNode, end: EndNode };
const edgeTypes = { routed: RoutedEdge };
const READABLE_ZOOM = 1.25;

export default function FlowDiagram({ run, now, selectedStep, onSelect, hideDisabled = true }) {
  const graph = useMemo(() => toGraph(run, { now, hideDisabled }), [run, now, hideDisabled]);
  const key = useMemo(() => shapeKey(graph.nodes, graph.edges), [graph]);
  const [laid, setLaid] = useState(null);
  const boxRef = useRef(null);
  const [size, setSize] = useState(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const measure = () => { const r = el.getBoundingClientRect(); setSize((s) => (s && s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height })); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    layout(graph.nodes, graph.edges)
      .then(({ nodes, routes }) => { if (alive) setLaid({ key, pos: new Map(nodes.map((n) => [n.id, n])), routes }); })
      .catch(() => { if (alive) setLaid({ key, pos: new Map(), routes: new Map() }); });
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
    type: 'routed',
    data: { ...e.data, points: laid?.key === key ? laid.routes?.get(e.id) : undefined },
    className: [e.data.taken && 'is-taken', e.data.live && 'is-live'].filter(Boolean).join(' '),
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    selectable: false,
  })), [graph, laid, key]);

  const focusId = graph.nodes.find((n) => n.data.active)?.id
    ?? [...graph.nodes].reverse().find((n) => n.data.status && n.data.status !== 'pending')?.id
    ?? null;
  // Computed once per layout (ReactFlow is keyed by the flow shape), so live
  // updates never move the user's viewport.
  const ready = Boolean(nodes && size && size.w > 0 && size.h > 0);
  const viewport = useMemo(
    () => (ready ? initialViewport({ nodes, width: size.w, height: size.h, minZoom: READABLE_ZOOM, maxZoom: READABLE_ZOOM, focusId }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, key],
  );

  return (
    <div ref={boxRef} className="diagram-box">
      {!ready || !viewport ? <div className="diagram-empty muted">Laying out…</div> : (
        <ReactFlow
          key={key}
          defaultViewport={viewport}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          minZoom={0.2}
          maxZoom={2}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          onNodeClick={(_, n) => onSelect(n.id)}
          onPaneClick={() => onSelect(null)}
        >
          <Background gap={20} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      )}
    </div>
  );
}
