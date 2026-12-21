import { useState } from 'react';
import { featureFile, fmtBytes } from '../archive.js';
import { fmtDuration } from '../format.js';
import GoalPanel, { PullRequest } from './GoalPanel.jsx';

function Folder({ path }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setMessage('Copied');
    } catch { setMessage('Select the path to copy it'); }
  }
  return <details className="feature-path">
    <summary>Folder path</summary>
    <div><code>{path}</code><button type="button" className="icon-btn" onClick={copy}>Copy</button>
      <span role="status">{message}</span></div>
  </details>;
}

function Retry({ id, project }) {
  const [message, setMessage] = useState('');
  const prompt = 'Use agent-flow-preview in project ' + project + ' with flow_start retry_id=' + id +
    '. Check the previous blocker and rerun the original task with fresh verification.';
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setMessage('Paste in your agent to start the retry.');
    } catch { setMessage(prompt); }
  }
  return <div><button type="button" className="icon-btn" onClick={copy}>Copy retry prompt · {id}</button>
    <span role="status">{message}</span></div>;
}

function Media({ row, item }) {
  const src = featureFile(row, item.path);
  if (!src) return null;
  const label = item.label || item.kind;
  if (/\.(png|jpe?g|webp)$/i.test(src)) return (
    <a className="thumb" href={src} target="_blank" rel="noopener noreferrer">
      <img src={src} loading="lazy" alt={label} /><span>{label} ↗</span>
    </a>
  );
  if (/\.(webm|mp4)$/i.test(src)) return (
    <div className="thumb">
      <video src={src} controls preload="none" aria-label={label} />
      <a href={src} target="_blank" rel="noopener noreferrer">{label} ↗</a>
    </div>
  );
  return null;
}

export function RecordHeading({ row }) {
  return (
    <header className="record-heading">
      <div>
        <div className="muted">{row.project} · {new Date(row.createdAt).toLocaleString()}</div>
        <h2>{row.title}</h2>
      </div>
      <span className={'status-pill pill-' + row.status}>
        <span className={'dot dot-' + row.status} /> {row.status}
      </span>
    </header>
  );
}

export default function FeatureCard({ row }) {
  const metrics = row.retrospective?.metrics;
  return (
    <article className="feature-card">
      <RecordHeading row={row} />
      {row.summary && <p className="dp-summary">{row.summary}</p>}
      <GoalPanel row={row} />
      {!!row.memoryChanges?.length && <p className="muted">{row.memoryChanges.join(' · ')}</p>}
      {!!row.openIds?.length && <details><summary>Open at completion · {row.openIds.length}</summary>
        {row.openIds.map(id => <Retry key={id} id={id} project={row.project} />)}
      </details>}
      {!!row.evidence?.length && <div className="media-strip">
        {row.evidence.map(item => <Media key={item.id} row={row} item={item} />)}
      </div>}
      <footer>
        <a className="report-link" target="_blank" rel="noopener noreferrer" href={featureFile(row)}>View report ↗</a>
        <PullRequest row={row} />
        {row.pr?.branch && <code>{row.pr.branch}</code>}
        <span className="muted">{metrics && (fmtDuration(metrics.totalSeconds) + ' · ' + metrics.agents + ' agents · ')}
          {fmtBytes(row.sizeBytes)}</span>
      </footer>
      {row.folder && <Folder path={row.folder} />}
    </article>
  );
}
