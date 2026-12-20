// Small display helpers shared by the components.

export function fmtDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const waiting = (t) => (t ? t.waiting_answer + t.waiting_approval + (t.idle ?? 0) : 0);

export const STATUS_ICON = {
  completed: '✓', waiting: 'Ⅱ', cancelled: '×', planned: '○', passed: '✓', in_progress: '●', blocked: '■',
  done: '✓', running: '●', failed: '✕', aborted: '✕', skipped: '↷', stopped: '■', pending: '○', unreported: '?',
};

export const SEGMENT_LABEL = {
  agent: 'Work', waiting_answer: 'Waiting for answer', waiting_approval: 'Waiting for approval', idle: 'Idle (no call)',
};
