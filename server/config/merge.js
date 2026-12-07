const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (isPlain(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!UNSAFE.has(k)) out[k] = clone(x);
    return out;
  }
  return v;
}

export function deepMerge(base, over) {
  const out = clone(base ?? {});
  for (const [k, v] of Object.entries(over ?? {})) {
    if (v === undefined || UNSAFE.has(k)) continue;
    out[k] = isPlain(v) && isPlain(out[k]) ? deepMerge(out[k], v) : clone(v);
  }
  return out;
}
