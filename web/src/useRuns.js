import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRun, fetchRuns, subscribe } from './api.js';

const keyOf = (r) => (r ? `${r.project}/${r.id}` : null);

function readHash() {
  const m = /^#\/([^/]+)\/([^/]+)$/.exec(window.location.hash);
  if (!m) return null;
  try { return `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`; } catch { return null; }
}

function splitKey(key) {
  const i = key.indexOf('/');
  return [key.slice(0, i), key.slice(i + 1)];
}

// Run list + selected run, kept fresh through the SSE stream.
export function useRuns() {
  const [runs, setRuns] = useState(null);
  const [selected, setSelected] = useState(readHash);
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [connected, setConnected] = useState(false);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const loadRuns = useCallback(async () => {
    try {
      const list = await fetchRuns();
      setRuns(list);
      setError(null);
      if (!selectedRef.current && list.length) setSelected(keyOf(list[0]));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const loadRun = useCallback(async (key) => {
    if (!key) { setRun(null); return; }
    try {
      const r = await fetchRun(...splitKey(key));
      if (selectedRef.current === key) setRun(r);
    } catch (e) {
      if (selectedRef.current === key) { setRun(null); setError(e.message); }
    }
  }, []);

  useEffect(() => { loadRuns(); }, [loadRuns]);

  useEffect(() => {
    setRun((cur) => (keyOf(cur) === selected ? cur : null));
    loadRun(selected);
    if (selected) {
      const [p, i] = splitKey(selected);
      const hash = `#/${encodeURIComponent(p)}/${encodeURIComponent(i)}`;
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
    }
  }, [selected, loadRun]);

  useEffect(() => {
    const onHash = () => { const k = readHash(); if (k) setSelected(k); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => subscribe((ev) => {
    loadRuns();
    if (keyOf(ev) === selectedRef.current) loadRun(selectedRef.current);
  }, (ok) => {
    setConnected(ok);
    if (ok) { loadRuns(); loadRun(selectedRef.current); }
  }), [loadRuns, loadRun]);

  return { runs, run, selected, select: setSelected, error, connected };
}

// Re-render every second while `active`, for live timers.
export function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return active ? now : undefined;
}
