import { fmtDuration, fmtDate } from '../format.js';

function runSeconds(r, now) {
  const a = Date.parse(r.createdAt);
  const b = r.status === 'running' ? now : Date.parse(r.updatedAt);
  return Number.isFinite(a) && Number.isFinite(b) ? (b - a) / 1000 : null;
}

export default function RunList({ runs, selected, onSelect, now }) {
  if (!runs) return <div className="runlist-empty muted">Loading…</div>;
  if (!runs.length) {
    return <div className="runlist-empty muted">No runs yet. Start one from your agent with <code>flow_start</code>.</div>;
  }
  return (
    <ul className="runlist">
      {runs.map((r) => {
        const key = `${r.project}/${r.id}`;
        return (
          <li key={key}>
            <button
              type="button"
              className={`run-item${key === selected ? ' is-selected' : ''}`}
              onClick={() => onSelect(key)}
              aria-current={key === selected ? 'true' : undefined}
            >
              <span className={`dot dot-${r.status}`} title={r.status} />
              <span className="run-main">
                <span className="run-title">{r.title}</span>
                <span className="run-meta muted">{r.project} · {fmtDate(r.createdAt)}</span>
              </span>
              <span className="run-time muted">{fmtDuration(runSeconds(r, now ?? Date.now()))}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
