import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function GateNode({ data, selected }) {
  const { title, decision, active } = data;
  const cls = ['gate', decision && `is-${decision}`, active && 'is-active', selected && 'is-selected'].filter(Boolean).join(' ');
  return (
    <div className={cls} title={title}>
      <Handle type="target" position={Position.Left} />
      <div className="gate-diamond" aria-hidden="true" />
      <div className="gate-label">
        <span className="gate-title">{title}</span>
        <span className="gate-decision">{decision ? decision : '—'}</span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export default memo(GateNode);
