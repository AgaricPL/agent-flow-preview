import { fmtDuration, STATUS_ICON } from '../format.js';

// One tab per iteration (branch/PR) plus "All". Shown only when the run has iterations.
export default function IterationTabs({ items, selected, onSelect }) {
  if (!items.length) return null;
  return (
    <div className="iter-tabs" role="tablist" aria-label="Iterations">
      <div role="presentation" className={`iter-tab${!selected ? ' is-selected' : ''}`}>
        <button type="button" role="tab" aria-selected={!selected} onClick={() => onSelect(null)}>All</button>
      </div>
      {items.map((it) => (
        <div key={it.name} role="presentation" className={`iter-tab${selected === it.name ? ' is-selected' : ''}${it.current ? ' is-current' : ''}`}>
          <button type="button" role="tab" aria-selected={selected === it.name} onClick={() => onSelect(it.name)} title={it.branch ?? it.name}>
            <span className={`status-icon s-${it.status}`}>{STATUS_ICON[it.status] ?? '○'}</span>
            <span className="iter-name">{it.name}</span>
            {it.branch && <code className="iter-branch">{it.branch}</code>}
            <span className="muted">{fmtDuration(it.totals.total)}</span>
            {it.tests && <span className={`tests-${it.tests}`}>tests {it.tests}</span>}
          </button>
          {it.pr && <a href={it.pr} target="_blank" rel="noreferrer">PR #{it.pr.split('/').pop()}</a>}
        </div>
      ))}
    </div>
  );
}
