// Thin client for the board server's REST + SSE API.

export async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

export const fetchRuns = () => getJson('/api/runs');

export const fetchRun = (project, id) =>
  getJson(`/api/runs/${encodeURIComponent(project)}/${encodeURIComponent(id)}`);

// Calls onRun({project, id}) for every changed run; returns an unsubscribe function.
export function subscribe(onRun, onState = () => {}) {
  const es = new EventSource('/api/stream');
  es.addEventListener('open', () => onState(true));
  es.addEventListener('error', () => onState(false));
  es.addEventListener('run', (ev) => {
    try { onRun(JSON.parse(ev.data)); } catch { /* ignore malformed */ }
  });
  return () => es.close();
}
