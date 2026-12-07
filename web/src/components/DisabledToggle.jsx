const KEY = 'agentflow.showDisabled';

export function loadShowDisabled() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function saveShowDisabled(on) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable */ }
}

export default function DisabledToggle({ on, onChange }) {
  return (
    <label className="disabled-toggle" title="Show stages that are turned off in the flow">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      Show disabled
    </label>
  );
}
