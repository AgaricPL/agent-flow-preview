import { featureFile, pullRequest } from '../archive.js';
import { STATUS_ICON } from '../format.js';

export function PullRequest({ row }) {
  const pr = pullRequest(row);
  return pr && <a className="text-button" href={pr.url} target="_blank" rel="noopener noreferrer">PR #{pr.number} ↗</a>;
}

function Proof({ item, row }) {
  const href = item?.path && featureFile(row, item.path);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{item.label || item.kind || item.id} ↗</a>
    : <span className="muted">{item?.label || 'Evidence unavailable'}</span>;
}

export default function GoalPanel({ row }) {
  const { goal, evidence = [] } = row;
  if (!goal?.criteria?.length) return null;
  const passed = goal.criteria.filter(c => c.status === 'passed').length;
  const proof = new Map(evidence.map(e => [e.id, e]));
  return (
    <details className="goal-panel">
      <summary>
        <span className="stat-label">Goal</span>
        <strong title={goal.title}>{goal.title}</strong>
        <progress value={passed} max={goal.criteria.length} aria-label="Criteria passed" />
        <span>{passed}/{goal.criteria.length} passed</span>
      </summary>
      <ul className="dp-list">
        {goal.criteria.map(c => (
          <li key={c.id}>
            <span className={'s-' + c.status}>{STATUS_ICON[c.status]} {({passed:'VERIFIED', pending:'NOT VERIFIED', blocked:'BLOCKED', failed:'FAILED'})[c.status] || c.status.replaceAll('_', ' ')}</span>
            <div>
              <strong>{c.description}</strong>
              <div className="proof-links muted">
                {c.verification}
                {(c.evidence || []).map(id => <Proof key={id} row={row} item={proof.get(id)} />)}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {!!row.goalHistory?.length && <details className="goal-revisions">
        <summary>Goal revisions ({row.goalHistory.length})</summary>
        <ol>
          {row.goalHistory.map((entry, i) => <li key={i}>
            <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
            <div><strong>{entry.goal.title}</strong><p>{entry.reason}</p></div>
          </li>)}
        </ol>
      </details>}
    </details>
  );
}
