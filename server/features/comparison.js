import { createHash } from 'node:crypto';

export const comparisonStyle = `
.compare { margin-bottom:22px }
.compare .bar { margin-bottom:14px }
.modes { display:flex; flex-wrap:wrap; gap:4px; background:var(--base); padding:4px; border-radius:12px }
.modes button { border:0; border-radius:8px; padding:8px 14px; background:none; color:var(--muted); font:600 .85rem system-ui; cursor:pointer }
.modes button[aria-pressed=true] { background:var(--accent); color:var(--paper) }
.compare strong { font-size:.94rem }
.compare figcaption b { color:var(--accent); letter-spacing:.09em; font-size:.75rem; margin-right:8px }
.compare input { width:100%; margin:14px 0 0; accent-color:var(--accent) }
.overlay { position:relative; isolation:isolate; background:white }
.overlay img { margin:0; border:0; border-radius:0; max-height:none }
.overlay img + img { position:absolute; inset:0 }
[data-mode=slider] .overlay img + img { clip-path:inset(0 0 0 var(--split,50%)) }
[data-mode=slider] .overlay:after { content:""; position:absolute; inset:0 auto 0 var(--split,50%); border-left:2px solid #009d87 }
[data-mode=diff] .overlay img + img { mix-blend-mode:difference }
.compare [hidden] { display:none }
`;

// Static source keeps the CSP digest identical in bundled and unbundled reports.
export const comparisonScript = `
for (const panel of document.querySelectorAll('.compare')) {
  const pair = panel.querySelector('.gallery');
  const overlay = panel.querySelector('.overlay');
  const controls = panel.querySelector('.modes');
  const range = panel.querySelector('input');
  const note = panel.querySelector('small');
  const images = [...pair.querySelectorAll('img')];
  for (const button of controls.children) {
    button.addEventListener('click', () => {
      const mode = button.value;
      for (const other of controls.children) other.setAttribute('aria-pressed', other === button);
      panel.dataset.mode = mode;
      pair.hidden = mode !== 'pair';
      overlay.hidden = !pair.hidden;
      range.hidden = mode !== 'slider';
      note.textContent = mode === 'diff' ? 'Unchanged pixels are black.' : mode === 'slider' ? 'Before on the left · After on the right' : '';
    });
  }
  range.addEventListener('input', () => overlay.style.setProperty('--split', range.value + '%'));
  Promise.all(images.map(img => img.decode())).then(() => {
    const [a,b] = images;
    if (a.naturalWidth !== b.naturalWidth || a.naturalHeight !== b.naturalHeight) {
      note.textContent = 'Dimensions differ. Only side by side is available.';
      return;
    }
    overlay.append(...images.map(img => img.cloneNode()));
    controls.hidden = false;
  }).catch(() => note.textContent = 'Could not load both screenshots.');
}
`.replaceAll('\r\n', '\n');
export const comparisonCsp = "script-src 'sha256-" + createHash('sha256').update(comparisonScript).digest('base64') + "'";
