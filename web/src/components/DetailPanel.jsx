import { useEffect } from 'react';
import { sumTotals } from '../flow/toGraph.js';
import { fmtDuration, fmtTime, waiting, SEGMENT_LABEL, STATUS_ICON } from '../format.js';

function Section({ title, children, empty }) {
  return (
    <section className="dp-section">
      <h3>{title}</h3>
      {empty ? <p className="muted">None</p> : children}
    </section>
  );
}

function segSeconds(s, now) {
  const a = Date.parse(s.startedAt);
  const b = s.endedAt ? Date.parse(s.endedAt) : now;
  return Number.isFinite(a) && Number.isFinite(b) ? (b - a) / 1000 : null;
}

function Attempt({ entry, now, showHeading }) {
  const t = sumTotals([entry], now);
  const q = entry.questions || [];
  // Closed segments of zero length (a call that switched kind at once) add nothing.
  const segments = (entry.segments || []).filter((s) => !s.endedAt || s.endedAt !== s.startedAt);
  return (
    <div className="dp-attempt">
      {showHeading && (
        <h3 className="dp-attempt-title">
          <span className={`status-icon s-${entry.status}`}>{STATUS_ICON[entry.status] ?? '○'}</span>
          {entry.iteration ? `${entry.iteration} · ` : ''}Attempt {entry.attempt ?? 1} · {entry.status}
        </h3>
      )}
      <dl className="dp-kv">
        <dt>Time</dt><dd>{fmtDuration(t.total)} <span className="muted">({fmtDuration(t.agent)} work / {fmtDuration(waiting(t))} waiting)</span></dd>
        <dt>Model used</dt><dd>{entry.modelUsed ?? <span className="muted">not reported</span>}</dd>
        {entry.tier && <><dt>Tier</dt><dd>{entry.tier}</dd></>}
        <dt>Model configured</dt><dd>{entry.modelConfigured ?? '—'}</dd>
        {entry.subagent && <><dt>Subagent</dt><dd><code>{entry.subagent}</code></dd></>}
      </dl>

      <Section title="Time segments" empty={!segments.length}>
        <ul className="dp-list">
          {segments.map((s, i) => (
            <li key={i} className={`seg seg-${s.kind}`}>
              <span className="seg-kind">{SEGMENT_LABEL[s.kind] ?? s.kind}</span>
              <span className="muted">{fmtTime(s.startedAt)}</span>
              <span className="seg-dur">{s.endedAt ? fmtDuration(segSeconds(s, now)) : `${fmtDuration(segSeconds(s, now))} …`}</span>
              {s.detail && <code className="seg-detail">{s.detail}</code>}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Files" empty={!entry.files?.length}>
        <ul className="dp-list">
          {(entry.files || []).map((f, i) => (
            <li key={i}><span className={`chg chg-${f.change}`}>{f.change}</span> <code>{f.path}</code></li>
          ))}
        </ul>
      </Section>

      <Section title="Commands" empty={!entry.commands?.length}>
        <ul className="dp-list">
          {(entry.commands || []).map((c, i) => <li key={i}><code>{c}</code></li>)}
        </ul>
      </Section>

      <Section title="Questions" empty={!q.length}>
        <ul className="dp-list">
          {q.map((x, i) => (
            <li key={i} className="qa">
              <div>{x.text}</div>
              <div className={x.answer !== undefined ? '' : 'muted'}>
                → {x.answer ?? (x.answeredAt ? 'answered' : 'waiting for answer')}
                {x.answeredAt && <span className="muted"> · after {fmtDuration((Date.parse(x.answeredAt) - Date.parse(x.askedAt)) / 1000)}</span>}
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Approvals" empty={!entry.approvals?.length}>
        <ul className="dp-list">
          {(entry.approvals || []).map((a, i) => (
            <li key={i}><code>{a.command || '(command)'}</code> <span className="muted">waited {fmtDuration(a.waitSeconds)}</span></li>
          ))}
        </ul>
      </Section>

      <Section title="Gate decisions" empty={!entry.gateDecisions?.length}>
        <ul className="dp-list">
          {(entry.gateDecisions || []).map((d, i) => (
            <li key={i}>
              <code>{d.gate}</code> <span className="muted">{d.var} = {JSON.stringify(d.value)} ({d.op} {JSON.stringify(d.operand)})</span>
              {' → '}<strong className={`dec dec-${d.result}`}>{d.result}</strong>
            </li>
          ))}
        </ul>
      </Section>

      {entry.notes?.length > 0 && (
        <Section title="Notes">
          <ul className="dp-list">{entry.notes.map((n, i) => <li key={i}>{n.text}</li>)}</ul>
        </Section>
      )}

      <Section title="Summary" empty={!entry.summary}>
        <p className="dp-summary">{entry.summary}</p>
      </Section>
    </div>
  );
}

function RunRollup({ run }) {
  const stages = (run.steps || []).filter((s) => run.flowSnapshot?.steps?.[s.id]?.type !== 'end');
  return (
    <>
      <Section title="Summary" empty={!run.summary}>
        <p className="dp-summary">{run.summary}</p>
      </Section>
      <Section title="Unfixed" empty={!run.unfixed?.length}>
        <ul className="dp-list">
          {(run.unfixed || []).map((text, i) => <li key={i}>{text}</li>)}
        </ul>
      </Section>
      <Section title="Stages" empty={!stages.length}>
        <ul className="dp-list">
          {stages.map((s, i) => (
            <li key={`${s.id}-${i}`}>
              <span className={`status-icon s-${s.status}`}>{STATUS_ICON[s.status] ?? '○'}</span>
              {' '}{s.title ?? s.id}
              <span className="muted">{s.iteration ? ` · ${s.iteration}` : ''} · {s.status}</span>
              {s.summary && <div>{s.summary}</div>}
              {s.files?.length > 0 && (
                <div className="muted">{s.files.map((f) => `${f.change} ${f.path}`).join(', ')}</div>
              )}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

export default function DetailPanel({ run, stepId, now, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const def = run.flowSnapshot?.steps?.[stepId];
  const entries = (run.steps || []).filter((s) => s.id === stepId);
  const deviations = (run.deviations || []).filter((d) => d.step === stepId || d.expected === stepId || d.reported === stepId);

  return (
    <aside className="detail" aria-label="Stage details">
      <header className="dp-header">
        <div>
          <div className="dp-kicker muted">{def?.type ?? 'step'} · <code>{stepId}</code></div>
          <h2>{def?.title ?? stepId}</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details">✕</button>
      </header>
      <div className="dp-body">
        {def?.enabled === false && <p className="muted">This stage is disabled in the flow and is skipped.</p>}
        {entries.length === 0 && def?.enabled !== false && <p className="muted">Not reached yet.</p>}
        {def?.type === 'end' && entries.length > 0 && <RunRollup run={run} />}
        {entries.some((e) => e.status === 'unreported') && (
          <p className="muted">The run finished before this stage was reported with flow_step.</p>
        )}
        {def?.type !== 'end' && [...entries].reverse().map((e, i) => (
          <Attempt key={entries.length - i} entry={e} now={now} showHeading={entries.length > 1} />
        ))}
        {deviations.length > 0 && (
          <Section title="Deviations">
            <ul className="dp-list">
              {deviations.map((d, i) => (
                <li key={i}>
                  {d.reason ?? `expected ${d.expected ?? '—'}, reported ${d.reported ?? '—'}`}
                  <span className="muted"> · {fmtTime(d.at)}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </aside>
  );
}
