import { useCallback, useEffect, useState } from 'react';
import { useRuns, useNow } from './useRuns.js';
import { sumTotals } from './flow/toGraph.js';
import { fmtDuration, waiting } from './format.js';
import RunList from './components/RunList.jsx';
import FlowDiagram from './components/FlowDiagram.jsx';
import DetailPanel from './components/DetailPanel.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import DisabledToggle, { loadShowDisabled, saveShowDisabled } from './components/DisabledToggle.jsx';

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
        {run.unfixed?.length > 0 && <p className="run-summary run-unfixed">Unfixed: {run.unfixed.join('; ')}</p>}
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
  const [showDisabled, setShowDisabled] = useState(loadShowDisabled);
  const toggleDisabled = useCallback((on) => { setShowDisabled(on); saveShowDisabled(on); }, []);
  const anyRunning = Boolean(runs?.some((r) => r.status === 'running'));
  const now = useNow(anyRunning);

  useEffect(() => { setStep(null); }, [selected]);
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
            <div className="diagram">
              <FlowDiagram run={run} now={now} selectedStep={step} onSelect={setStep} hideDisabled={!showDisabled} />
            </div>
          </>
        ) : (
          <div className="main-empty muted">{runs?.length ? 'Loading run…' : 'Select a run'}</div>
        )}
      </main>
      {step && run && <DetailPanel run={run} stepId={step} now={now} onClose={close} />}
    </div>
  );
}
