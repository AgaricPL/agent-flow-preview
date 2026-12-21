import { comparisonCsp, comparisonScript, comparisonStyle } from './comparison.js';

const style = `
:root { color-scheme:light; --ink:#172a38; --muted:#526478; --line:#dae3ea; --paper:#fff; --base:#f3f6f9; --accent:#176353; --wash:#daf5e8; }
* { box-sizing:border-box }
body { margin:auto; max-width:1100px; padding:24px clamp(16px,5vw,56px) 72px; background:var(--base); color:var(--ink); font:16px/1.55 system-ui,sans-serif; overflow-wrap:anywhere }
header, .bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px }
header { padding:8px 0 24px; color:var(--muted); font-size:.875rem }
header strong { color:var(--accent); letter-spacing:.12em }
section, article, footer { padding:clamp(16px,3vw,32px); margin-bottom:18px; border:1px solid var(--line); background:var(--paper); border-radius:16px }
article { border-top:4px solid var(--accent) }
h1, h2, p, ul, dl, figure { margin:0 }
h1 { font-size:clamp(1.7rem,4vw,2.7rem); line-height:1.15; letter-spacing:-.03em; margin:18px 0 }
h2 { font-size:1.16rem; margin-bottom:14px }
p { white-space:pre-wrap }
a { color:var(--accent); text-underline-offset:3px }
small, dt, figcaption, .muted { color:var(--muted); font-size:.86rem }
mark { font-weight:600; color:var(--accent); background:var(--wash); border-radius:20px; font-size:.8rem; padding:3px 12px }
mark.problem { background:#ffedd9; color:#914010 }
dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(115px,1fr)); gap:14px; margin-top:20px }
dd { margin:0; font-size:1.35rem; font-weight:650; font-variant-numeric:tabular-nums }
details { margin-top:16px }
summary { cursor:pointer; font-weight:600 }
ul { padding-left:20px }
li + li { margin-top:6px }
.row { border-top:1px solid var(--line); margin-top:14px; padding-top:14px }
.gallery { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr)); gap:20px }
figure { min-width:0 }
img,video { display:block; object-fit:contain; width:100%; max-height:430px; background:var(--base); border:1px solid var(--line); border-radius:8px; margin-bottom:8px }
:target { outline:2px solid var(--accent); outline-offset:4px }
footer { font-size:.9rem }
@media(prefers-color-scheme:dark) { :root { color-scheme:dark; --ink:#e0e9f2; --muted:#afc0cf; --line:#344456; --paper:#172331; --base:#101822; --accent:#78dcb8; --wash:#1e3a34 } }
@media print { section,article,footer,figure { break-inside:avoid } body { padding:0 } }
`;

const esc = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const verification = s => ({passed:'VERIFIED', pending:'NOT VERIFIED', failed:'FAILED', blocked:'BLOCKED'})[s] ?? 'NOT VERIFIED';
const status = (s, label = s) => `<mark class="${['done', 'passed', 'completed', 'pass'].includes(s) ? '' : 'problem'}">${esc(label)}</mark>`;
const list = (items) => `<ul>${items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`;
const section = (name, body) => body ? `<section><h2>${esc(name)}</h2>${body}</section>` : '';
const seconds = (n) => `${Math.floor(n / 60)}m ${Math.floor(n % 60)}s`;
const stats = (metrics) => {
  const values = [
    ['Elapsed', seconds(metrics.totalSeconds)], ['Waiting', seconds(metrics.waitingSeconds)],
    ['Agents', metrics.agents], ['Agent time', seconds(metrics.agentSeconds)],
    ['Fixes', metrics.fixes], ['Approvals', metrics.approvals],
    ['Tokens', metrics.tokens], ['Cost', metrics.cost],
  ];
  return `<dl>${values.filter(([, n]) => n != null).map(([label, n]) => `<div><dt>${label}</dt><dd>${esc(n)}</dd></div>`).join('')}</dl>`;
};

function evidenceCard(e) {
  const file = esc(e.path);
  const title = esc(e.label || e.id);
  let preview = '';
  if (e.kind === 'screenshot') preview = `<a href="${file}"><img ${e.phase ? "" : 'loading="lazy"'} src="${file}" alt="${title}"></a>`;
  if (e.kind === 'video') preview = `<video src="${file}" preload="metadata" controls></video>`;
  const assertion = e.assertion ? `<p>${status(e.assertion.passed ? 'passed' : 'failed')} Expected ${esc(e.assertion.expected)} · Actual ${esc(e.assertion.actual)}</p>` : '';
  const phase = e.phase ? '<b>' + esc(e.phase.toUpperCase()) + '</b>' : '';
  return `<figure id="ev-${esc(e.id)}">${preview}<figcaption>${phase || esc(e.kind)} · <a href="${file}">${title}</a></figcaption>${assertion}</figure>`;
}

function comparisons(f) {
  const used = new Set();
  const groups = new Map();
  for (const e of f.evidence) {
    if (e.kind !== 'screenshot' || !['before','after'].includes(e.phase)) continue;
    const key = JSON.stringify([e.iteration, e.criterionId]);
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[e.phase] = e;
  }
  let html = '';
  for (const { before, after } of groups.values()) {
    if (!after) continue;
    const goal = f.passes.find(p => p.iteration === after.iteration)?.goal ?? f.goal;
    const c = goal?.criteria.find(item => item.id === after.criterionId);
    const title = esc(c?.description ?? after.label) + (after.iteration ? ' · ' + esc(after.iteration) : '');
    if (!before) {
      if (c?.newPage) {
        html += `<strong>${title} · New page (no baseline)</strong>${evidenceCard(after)}`;
        used.add(after);
      }
      continue;
    }
    used.add(before);
    used.add(after);
    html += `<div class="compare">
      <div class="bar"><strong>${title}</strong><div class="modes" hidden>
      <button value="pair" aria-pressed="true">Side by side</button>
      <button value="slider" aria-pressed="false">Slider</button>
      <button value="diff" aria-pressed="false">Diff</button></div></div>
      <div class="gallery">${evidenceCard(before)}${evidenceCard(after)}</div>
      <div class="overlay" hidden></div>
      <input type="range" aria-label="Before and after split" hidden>
      <small role="status"></small></div>`;
  }
  const rest = f.evidence.filter(e => !used.has(e));
  return html + (rest.length ? `<div class="gallery">${rest.map(evidenceCard).join('')}</div>` : '');
}

function criterion(c) {
  const links = (c.evidence ?? []).map((id) => `<a href="#ev-${esc(id)}">${esc(id)}</a>`).join(' · ');
  return `<div class="row"><div class="bar"><strong>${esc(c.description)}</strong>${status(c.status, verification(c.status))}</div>
    <small>${esc(c.verification)} ${links}</small>
    ${c.baselineReason ? `<p>Baseline unavailable · ${esc(c.baselineReason)}</p>` : ''}</div>`;
}

const githubPr = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const missingPr = publish => publish === false ? 'Local only · No pull request' : 'No pull request confirmed';

function pullRequest(pr, publish) {
  if (!pr?.url) return `<div class="bar row">${status(missingPr(publish))}</div>`;
  const link = githubPr.test(pr.url) ?
    `<a href="${pr.url}" rel="noreferrer">View pull request ↗</a>` : esc(pr.url);
  return `<div class="bar row"><code>${esc(pr.branch)} · ${esc(pr.sha?.slice(0, 10))}</code>${link}</div>`;
}

export function renderReport(f) {
  const { metrics, recommendations } = f.retrospective;
  const passes = f.passes.map((p) => `<details><summary>${esc(p.iteration || 'Earlier pass')}</summary>
    ${pullRequest(p.pr, f.publish)}${p.goal?.criteria.map(criterion).join('') || ''}</details>`).join('');
  const changes = (f.goalHistory ?? []).map((p) => `<details><summary>${esc(p.goal.title)} · ${esc(p.at)}</summary>
    <p>${esc(p.reason)}</p>${p.goal.criteria.map(criterion).join('')}</details>`).join('');
  const agents = f.agents.map((a) => `<div class="row"><div class="bar"><strong>${esc(a.role)} · ${esc(a.model || 'model unavailable')}</strong>${status(a.status)}</div>
    <p>${esc(a.task)}</p><small>${esc(a.summary)}</small></div>`).join('');
  const steps = f.steps.map((s) => `<div class="row"><div class="bar"><strong>${esc(s.title || s.id)}${s.iteration ? ' · ' + esc(s.iteration) : ''}</strong>${status(s.testResult || s.status)}</div>
    <p>${esc(s.summary)}</p></div>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${comparisonCsp}; style-src 'unsafe-inline'; img-src 'self' file:; media-src 'self' file:">
<title>${esc(f.title)} · Agent Flow</title><style>${style}${comparisonStyle}</style></head>
<body>
<header><strong>AGENT FLOW</strong><span>Feature report · ${esc(f.createdAt)}</span></header>
<article><div class="bar"><span class="muted">${esc(f.project)} · ${esc(f.tool)}</span>${status(f.status)}</div>
<h1>${esc(f.title)}</h1><p>${esc(f.summary)}</p>
${f.task ? `<details><summary>Original request</summary><p>${esc(f.task)}</p></details>` : ''}
${stats(metrics)}${pullRequest(f.pr, f.publish)}</article>
${section('Open issues', f.unfixed.length && list(f.unfixed))}
${section('Goal', f.goal && `<p>${esc(f.goal.title)}</p>${f.goal.criteria.map(criterion).join('')}`)}
${section('Goal revisions', changes)}
${section('Previous iterations', passes)}
${section('Evidence', comparisons(f))}
${section('Project memory', f.memoryChanges?.length && list(f.memoryChanges))}
${section('Agents', agents)}
${section('Implementation and verification', steps)}
${section('Changed files', f.files.length && list(f.files))}
${section('Retrospective', `<p>${metrics.commands} reported commands · ${metrics.repeatedCommands} repeats · ${metrics.failures} failed steps</p>
${recommendations.length ? list(recommendations) : '<small>No recommendations for this run.</small>'}`)}
<footer class="bar"><span>Local archive · ${esc(f.id)}</span><a href="summary.md">Markdown summary</a></footer>
${f.evidence.some(e => e.phase) ? `<script>${comparisonScript}</script>` : ''}</body></html>`;
}

export function renderMarkdown(f) {
  const plain = (s) => esc(s).replace(/[\\!@*[\]#()_`~|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  return [
    '# ' + plain(f.title), plain(f.status) + ' · ' + plain(f.createdAt), plain(f.summary),
    githubPr.test(f.pr?.url) ? '[View pull request](' + f.pr.url + ')' : missingPr(f.publish),
    ...(f.goal?.criteria ?? []).map((c) => '- ' + plain(verification(c.status)) + ' · ' + plain(c.description)),
    ...f.evidence.map((e) => `[${plain(e.label || e.id)}](${e.path})`),
    ...f.unfixed.map((s) => '- Open issue · ' + plain(s)),
    ...f.retrospective.recommendations.map((s) => '- ' + plain(s)),
  ].join('\n\n') + '\n';
}
