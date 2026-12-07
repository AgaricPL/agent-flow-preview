// Masks secrets in free text before it is stored in a run file.
const RULES = [
  [/(Authorization:\s*Bearer\s+)[^\s"']+/gi, '$1***'],
  [/\b([\w-]*(?:token|password|secret|api[_-]?key)["']?\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s&"']+)/gi,
    (m, pre) => {
      const q = m[pre.length];
      return q === '"' || q === "'" ? `${pre}${q}***${q}` : `${pre}***`;
    }],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '***'],
];

export function redact(text) {
  if (typeof text !== 'string') return text;
  return RULES.reduce((acc, [re, rep]) => acc.replace(re, rep), text);
}
