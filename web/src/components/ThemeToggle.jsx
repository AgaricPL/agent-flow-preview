import { useEffect, useState } from 'react';

const KEY = 'agentflow.theme';
const ORDER = ['system', 'light', 'dark'];
const LABEL = { system: 'System', light: 'Light', dark: 'Dark' };
const ICON = { system: '◐', light: '☀', dark: '☾' };

function load() {
  try {
    const v = localStorage.getItem(KEY);
    return ORDER.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export default function ThemeToggle() {
  const [mode, setMode] = useState(load);

  useEffect(() => {
    const root = document.documentElement;
    if (mode === 'system') delete root.dataset.theme;
    else root.dataset.theme = mode;
    try {
      if (mode === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, mode);
    } catch { /* storage unavailable */ }
  }, [mode]);

  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => setMode(next)}
      title={`Theme: ${LABEL[mode]} (click for ${LABEL[next]})`}
      aria-label={`Theme: ${LABEL[mode]}`}
    >
      <span aria-hidden="true">{ICON[mode]}</span> {LABEL[mode]}
    </button>
  );
}
