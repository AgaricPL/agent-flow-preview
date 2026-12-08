import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer } from '@xyflow/react';

function pathOf(points) {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
}

function labelAt(points) {
  if (points.length > 2) return points[1];
  const a = points[0];
  const b = points[points.length - 1];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function RoutedEdge({ id, sourceX, sourceY, targetX, targetY, data, markerEnd, style, label }) {
  const points = data?.points?.length >= 2
    ? data.points
    : [{ x: sourceX, y: sourceY }, { x: targetX, y: targetY }];
  const at = labelAt(points);
  return (
    <>
      <BaseEdge id={id} path={pathOf(points)} markerEnd={markerEnd} style={style} />
      {label != null && label !== '' && (
        <EdgeLabelRenderer>
          <div
            className="edge-label"
            style={{ transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)` }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export default memo(RoutedEdge);
