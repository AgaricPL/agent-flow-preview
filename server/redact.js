// Masks secrets in free text before it is stored in a run file.
const RULES = [
  [/(Authorization:\s*Bearer\s+)[^\s"']+/gi, '$1***'],
  [/\b([\w-]*(?:token|password|secret|api[_-]?key)["']?[ \t]*[=:][ \t]*)(?:"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s&"']+)/gi,
    (m, pre) => {
      const q = m[pre.length];
      if (q !== '"' && q !== "'") return `${pre}***`;
      const closed = m.length > pre.length + 1 && m.endsWith(q);
      return `${pre}${q}***${closed ? q : ''}`;
    }],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '***'],
];

export function redact(text) {
  if (typeof text !== 'string') return text;
  return RULES.reduce((acc, [re, rep]) => acc.replace(re, rep), text);
}
