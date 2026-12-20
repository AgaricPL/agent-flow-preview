import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import { fmtDuration, waiting, STATUS_ICON } from '../format.js';

function StageNode({ data, selected }) {
  const { title, status, totals, tier, model, attempt, disabled, active } = data;
  const cls = ['stage', `is-${status}`, disabled && 'is-disabled', active && 'is-active', selected && 'is-selected']
    .filter(Boolean).join(' ');
  const badge = model && model !== 'session' ? `${tier} · ${model}` : tier;
  const started = status !== 'pending';
  return (
    <div className={cls} title={disabled ? `${title} (disabled)` : title}>
      <Handle type="target" position={Position.Left} />
      <div className="stage-head">
        <span className={`status-icon s-${status}`} aria-label={status}>{STATUS_ICON[status] ?? '○'}</span>
        <span className="stage-title">{title}</span>
        {attempt > 1 && <span className="badge badge-attempt" title={`attempt ${attempt}`}>×{attempt}</span>}
      </div>
      <div className="stage-time">
        {disabled ? <span className="muted">disabled</span> : started ? (
          <>
            <span className="time-total">{fmtDuration(totals.total)}</span>
            <span className="muted"> {fmtDuration(totals.agent)} / {fmtDuration(waiting(totals))}</span>
          </>
        ) : <span className="muted">not started</span>}
      </div>
      <div className="stage-foot">
        {data.agents && <span className="badge agent-count">{data.agents} {data.agents === 1 ? 'agent' : 'agents'}</span>}
        {badge && <span className="badge">{badge}</span>}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export default memo(StageNode);
