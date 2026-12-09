import { fmtDuration, STATUS_ICON } from '../format.js';

// One tab per iteration (branch/PR) plus "All", then the PR links. Shown only
// when the run has iterations.
export default function IterationTabs({ items, selected, onSelect }) {
  if (!items.length) return null;
  const withPr = items.filter((it) => it.pr);
  return (
    <div className="iter-bar">
      <div className="iter-tabs" role="tablist" aria-label="Iterations">
        <button type="button" role="tab" aria-selected={!selected} className={`iter-tab${!selected ? ' is-selected' : ''}`} onClick={() => onSelect(null)}>
          All
        </button>
        {items.map((it) => (
          <button
            key={it.name}
            type="button"
            role="tab"
            aria-selected={selected === it.name}
            className={`iter-tab${selected === it.name ? ' is-selected' : ''}${it.current ? ' is-current' : ''}`}
            onClick={() => onSelect(it.name)}
            title={it.branch ?? it.name}
          >
            <span className={`status-icon s-${it.status}`}>{STATUS_ICON[it.status] ?? '○'}</span>
            <span className="iter-name">{it.name}</span>
            {it.branch && <code className="iter-branch">{it.branch}</code>}
            <span className="muted">{fmtDuration(it.totals.total)}</span>
            {it.tests && <span className={`tests-${it.tests}`}>tests {it.tests}</span>}
          </button>
        ))}
      </div>
      {withPr.length > 0 && (
        <div className="iter-links">
          {withPr.map((it) => (
            <a key={it.name} href={it.pr} target="_blank" rel="noreferrer">{it.name}: PR #{it.pr.split('/').pop()}</a>
          ))}
        </div>
      )}
    </div>
  );
}
