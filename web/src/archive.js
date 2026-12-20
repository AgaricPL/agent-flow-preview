export function featureFile(row, path = 'index.html') {
  if (typeof path !== 'string') return null;
  const parts = [row.project, row.id, ...path.split(/[\\/]/)];
  if (parts.some(p => !p || p === '.' || p === '..' || /[:\\/]/.test(p))) return null;
  return '/api/features/' + parts.map(encodeURIComponent).join('/');
}

export function pullRequest(row) {
  const match = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/[^/?#]+\/[^/?#]+\/pull\/(\d+)\/?$/i.exec(row.pr?.url);
  return match ? { url: match[0], number: match[1] } : null;
}

function localDay(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function matches(row, { project, status, date, query }) {
  if (project && row.project !== project) return false;
  if (status && row.status !== status) return false;
  if (date && localDay(row.createdAt) !== date) return false;
  const pr = pullRequest(row);
  const index = [row.title, row.project, row.branch, row.pr?.branch, pr?.url, pr && ('#' + pr.number)]
    .join(' ').toLowerCase();
  return (query || '').toLowerCase().trim().split(/\s+/).every(word => index.includes(word));
}

export function insightTotals(rows) {
  const totals = {};
  for (const { retrospective } of rows) {
    for (const [k, v] of Object.entries(retrospective?.metrics || {})) {
      if (Number.isFinite(v)) totals[k] = (totals[k] || 0) + v;
    }
  }
  return totals;
}

export function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return (bytes / 1024 ** 3).toFixed(1) + ' GB';
}
