// Masks secrets in free text before it is stored in a run file.
const RULES = [
  [/(Authorization:\s*Bearer\s+)[^\s"']+/gi, '$1***'],
  [/\b((?:token|password|secret|api_?key)=)[^\s&"']+/gi, '$1***'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '***'],
];

export function redact(text) {
  if (typeof text !== 'string') return text;
  return RULES.reduce((acc, [re, rep]) => acc.replace(re, rep), text);
}
