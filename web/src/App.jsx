import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRuns, useNow } from './useRuns.js';
import { sumTotals } from './flow/toGraph.js';
import { iterationsOf, runForIteration } from './flow/iterations.js';
import { fmtDuration, fmtTime, waiting } from './format.js';
import RunList from './components/RunList.jsx';
import FlowDiagram from './components/FlowDiagram.jsx';
import DetailPanel from './components/DetailPanel.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import IterationTabs from './components/IterationTabs.jsx';
import DisabledToggle, { loadShowDisabled, saveShowDisabled } from './components/DisabledToggle.jsx';

function Unfixed({ items }) {
  if (!items?.length) return null;
  const multi = items.length > 1;
  const long = items.some((text) => text.length > 160 || text.includes('\n'));
  if (!multi && !long) return <p className="run-summary run-unfixed">Unfixed: {items[0]}</p>;
  return (
    <details className="run-unfixed">
      <summary>Unfixed{multi ? ` (${items.length})` : ''}</summary>
      <ul>
        {items.map((text, i) => <li key={i}>{text}</li>)}
      </ul>
    </details>
  );
}

function RunLog({ run }) {
  const rows = run.journal || [];
  if (!rows.length) return null;
  return (
    <details className="run-log" open>
      <summary>Log ({rows.length})</summary>
      <ol>
        {rows.map((row, i) => (
          <li key={`${row.at}-${i}`}>
            <span className="muted">{fmtTime(row.at)}</span>
            {' '}{row.kind}
            {row.step ? ` ${row.step}` : ''}
            {row.status ? ` ${row.status}` : ''}
            {row.next ? ` → ${row.next}` : ''}
            {row.text ? <span className="run-log-text"> {row.text}</span> : null}
          </li>
        ))}
      </ol>
      <p className="muted">~/.agentflow/runs/{run.project}/{run.id}.log</p>
    </details>
  );
}

function RunHeader({ run, now }) {
  const t = sumTotals(run.steps || [], now);
  return (
    <div className="run-header">
      <div className="run-header-main">
        <h1>{run.title}</h1>
        <div className="run-header-meta muted">
          <span>{run.tool}</span>
          <span>·</span>
          <span>{run.skill}</span>
          <span>·</span>
          <span>{run.project}</span>
        </div>
        {run.summary && <p className="run-summary">{run.summary}</p>}
        <Unfixed items={run.unfixed} />
      </div>
      <div className="run-header-stats">
        <div className="stat">
          <span className="stat-label">Total</span>
          <span className="stat-value">{fmtDuration(t.total)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Work / waiting</span>
          <span className="stat-value">{fmtDuration(t.agent)} / {fmtDuration(waiting(t))}</span>
        </div>
        <span className={`status-pill pill-${run.status}`}>
          <span className={`dot dot-${run.status}`} /> {run.status}
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const { runs, run, selected, select, error, connected } = useRuns();
  const [step, setStep] = useState(null);
  const [iteration, setIteration] = useState(null);
  const [showDisabled, setShowDisabled] = useState(loadShowDisabled);
  const toggleDisabled = useCallback((on) => { setShowDisabled(on); saveShowDisabled(on); }, []);
  const anyRunning = Boolean(runs?.some((r) => r.status === 'running'));
  const now = useNow(anyRunning);

  useEffect(() => { setStep(null); setIteration(null); }, [selected]);
  const iterations = useMemo(() => (run ? iterationsOf(run, now) : []), [run, now]);
  const shown = useMemo(() => runForIteration(run, iteration), [run, iteration]);
  const close = useCallback(() => setStep(null), []);

  return (
    <div className={`app${step && run ? ' has-detail' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Agent Flow Preview
        </div>
        <div className="topbar-right">
          <span className={`conn${connected ? ' is-on' : ''}`} title={connected ? 'Live updates on' : 'Reconnecting…'}>
            {connected ? 'live' : 'offline'}
          </span>
          <DisabledToggle on={showDisabled} onChange={toggleDisabled} />
          <ThemeToggle />
        </div>
      </header>
      <nav className="sidebar" aria-label="Runs">
        <div className="sidebar-title muted">Runs</div>
        <RunList runs={runs} selected={selected} onSelect={select} now={now} />
      </nav>
      <main className="main">
        {error && <div className="banner">{error}</div>}
        {run ? (
          <>
            <RunHeader run={run} now={now} />
            <IterationTabs items={iterations} selected={iteration} onSelect={setIteration} />
            <div className="diagram">
              <FlowDiagram run={shown} now={now} selectedStep={step} onSelect={setStep} hideDisabled={!showDisabled} />
            </div>
            <RunLog run={run} />
          </>
        ) : (
          <div className="main-empty muted">{runs?.length ? 'Loading run…' : 'Select a run'}</div>
        )}
      </main>
      {step && run && <DetailPanel run={shown} stepId={step} now={now} onClose={close} />}
    </div>
  );
}
