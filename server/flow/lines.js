import { parseDocument, LineCounter } from 'yaml';

// Parse YAML text keeping enough position info to map JSON paths to line numbers.
export function parseWithLines(text) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  const syntaxError = doc.errors[0];
  return {
    doc,
    value: syntaxError ? undefined : doc.toJS(),
    syntaxError: syntaxError
      ? { message: syntaxError.message.split('\n')[0], line: syntaxError.linePos?.[0]?.line }
      : null,
    // Line (1-based) of the deepest existing node along `segments`.
    lineOf(segments) {
      for (let n = segments.length; n >= 0; n--) {
        const node = n === 0 ? doc.contents : doc.getIn(segments.slice(0, n), true);
        if (node && node.range) return lineCounter.linePos(node.range[0]).line;
      }
      return undefined;
    },
  };
}
