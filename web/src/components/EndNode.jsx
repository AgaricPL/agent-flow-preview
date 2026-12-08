import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function EndNode({ data, selected }) {
  const reached = data.status !== 'pending';
  const cls = ['end', reached && 'is-reached', data.status === 'stopped' && 'is-stopped', selected && 'is-selected']
    .filter(Boolean).join(' ');
  return (
    <div className={cls} title={data.summary ? `${data.title}\n${data.summary}` : data.title}>
      <Handle type="target" position={Position.Left} />
      <span className="end-title">{data.title}</span>
      {data.summary && <span className="end-summary">{data.summary}</span>}
    </div>
  );
}

export default memo(EndNode);
