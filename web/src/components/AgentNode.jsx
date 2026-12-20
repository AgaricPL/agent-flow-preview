import { Handle, Position } from '@xyflow/react';
import { fmtDuration, STATUS_ICON } from '../format.js';

export default function AgentNode({ data: { agent, active, duration }, selected }) {
  const { role, status, task, attempt, model, id } = agent;
  return (
    <div className={`stage agent-node is-${status}${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}`}
      title={`${role || id} · ${status}\n${task || ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="stage-head">
        <span className={`status-icon s-${status}`}>{STATUS_ICON[status]}</span>
        <span className="stage-title">{role || id}</span>
        {attempt > 1 && <span className="badge badge-attempt">×{attempt}</span>}
      </div>
      <div className="agent-task muted">{task}</div>
      <div className="stage-foot">
        <span className={`s-${status}`}>{status}</span>
        {model && <span className="badge">{model}</span>}
        <span className="time-total">{fmtDuration(duration)}</span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
