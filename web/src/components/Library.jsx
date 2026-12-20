import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../api.js';
import { matches, fmtBytes, insightTotals } from '../archive.js';
import { fmtDuration } from '../format.js';
import { PullRequest } from './GoalPanel.jsx';
import FeatureCard, { RecordHeading } from './FeatureCard.jsx';

function Settings({ data }) {
  return (
    <>
      <p className="muted">These are the machine settings. Edit <code>~/.agentflow/settings.yaml</code> and check the installation with <code>agentflow doctor</code>.</p>
      <div className="settings-grid">
        {Object.entries(data).map(([section, options]) => {
          if (!options || typeof options !== 'object') return null;
          return (
            <section key={section} className="record">
              <h2>{section}</h2>
              <dl className="dp-kv">
                {Object.entries(options).map(([key, value]) => (
                  <div key={key}><dt>{key}</dt><dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd></div>
                ))}
                {section === 'features' && <div><dt>Disk usage</dt><dd>{fmtBytes(data.archiveBytes)}</dd></div>}
              </dl>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Metrics({ totals }) {
  return (
    <dl className="metric-list">
      {[
        ['Elapsed', fmtDuration(totals.totalSeconds)],
        ['Subagents', totals.agents],
        ['Combined agent time', fmtDuration(totals.agentSeconds)],
        ['Approvals', totals.approvals],
        ['Approval time', fmtDuration(totals.approvalSeconds)],
        ['Repeated commands', totals.repeatedCommands],
        ['Fixes', totals.fixes],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
    </dl>
  );
}

function Insight({ row }) {
  const { recommendations, metrics, repeatedCommands, repeatedApprovals } = row.retrospective;
  return (
    <article className="record">
      <RecordHeading row={row} />
      {recommendations.length ? <ul>{recommendations.map((text, i) => <li key={i}>{text}</li>)}</ul>
        : <p className="muted">No recommendations for this run.</p>}
      <details>
        <summary>Run statistics</summary>
        <Metrics totals={metrics} />
        {metrics.tokens != null && <p>Tokens · {metrics.tokens.toLocaleString()}</p>}
        {metrics.cost != null && <p>Cost · {metrics.cost}</p>}
        {[['Repeated commands', repeatedCommands], ['Repeated approvals', repeatedApprovals]].map(([label, list]) =>
          !!list?.length && <p key={label}>{label} · {list.map(r => r.name + ' × ' + r.count).join(', ')}</p>)}
      </details>
    </article>
  );
}

function Filter({ label, field, rows, value, onChange }) {
  const options = [...new Set(rows.map(r => r[field]).filter(Boolean))].sort();
  return <select value={value || ''} aria-label={label} onChange={e => onChange(field, e.target.value)}>
    <option value="">{label}</option>
    {options.map(opt => <option key={opt}>{opt}</option>)}
  </select>;
}

function Records({ rows, page, onOpen }) {
  const [filters, setFilters] = useState({});
  const [limit, setLimit] = useState(20);
  const update = (key, value) => {
    setFilters(key ? { ...filters, [key]: value } : {});
    setLimit(20);
  };
  const list = useMemo(() => rows.filter(row => matches(row, filters)), [rows, filters]);
  const insights = page === 'Insights';
  return (
    <>
      <div className="filters">
        <input type="search" aria-label="Search" placeholder="Search title, project, branch or PR" value={filters.query || ''}
          onChange={e => update('query', e.target.value)} />
        <Filter label="All projects" field="project" rows={rows} value={filters.project} onChange={update} />
        <Filter label="All statuses" field="status" rows={rows} value={filters.status} onChange={update} />
        <input type="date" aria-label="Date" value={filters.date || ''} onChange={e => update('date', e.target.value)} />
        <button type="button" className="icon-btn" onClick={() => update()}>Reset</button>
      </div>
      {!list.length ? <p className="muted">{rows.length ? 'No matching results.' : 'No records yet.'}</p> : (
        <>
          <p className="muted">{list.length} {list.length === 1 ? 'result' : 'results'} · Newest first</p>
          {insights && <Metrics totals={insightTotals(list)} />}
          <div className="record-list">
            {list.slice(0, limit).map(row => {
              const key = row.project + '/' + row.id;
              if (page === 'Features') return <FeatureCard key={key} row={row} />;
              if (insights) return <Insight key={key} row={row} />;
              return (
                <article key={key} className="record">
                  <RecordHeading row={row} />
                  <footer>
                    <button className="text-button" type="button" onClick={() => onOpen(key)}>Open diagram →</button>
                    <PullRequest row={row} />
                    <span className="muted">{row.tool}</span>
                  </footer>
                </article>
              );
            })}
          </div>
          {list.length > limit && <button className="icon-btn load-more" type="button" onClick={() => setLimit(limit + 20)}>Show more</button>}
        </>
      )}
    </>
  );
}

async function load(page) {
  if (page === 'Settings') return getJson('/api/settings');
  if (page === 'Features') return getJson('/api/features');
  if (page === 'History') return getJson('/api/runs?all=1');
  const [archive, recent] = await Promise.all([getJson('/api/features'), getJson('/api/runs?all=1')]);
  const byRun = new Map();
  for (const row of [...recent, ...archive]) {
    if (row.retrospective) byRun.set(row.project + '/' + row.id, row);
  }
  return [...byRun.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export default function Library({ page, onOpen }) {
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    load(page).then(value => { if (active) setData(value); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [page, refresh]);
  return (
    <main className="library">
      <div className="library-content">
        <header className="record-heading">
          <h1>{page}</h1>
          <button type="button" className="icon-btn" onClick={() => setRefresh(refresh + 1)}>Refresh</button>
        </header>
        {error && <p className="banner" role="alert">{error}</p>}
        {!data && !error && <p role="status">Loading…</p>}
        {data && (page === 'Settings' ? <Settings data={data} /> : <Records rows={data} page={page} onOpen={onOpen} />)}
      </div>
    </main>
  );
}
