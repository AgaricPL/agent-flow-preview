import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function EndNode({ data, selected }) {
  const reached = data.status !== 'pending';
  const cls = ['end', reached && 'is-reached', data.status === 'stopped' && 'is-stopped', selected && 'is-selected']
    .filter(Boolean).join(' ');
  return (
    <div className={cls} title={data.title}>
      <Handle type="target" position={Position.Left} />
      <span>{data.title}</span>
    </div>
  );
}

export default memo(EndNode);
