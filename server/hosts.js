const EFFORT_TOKEN = /^[A-Za-z0-9._-]+$/;

export const AGENT_TOOLS = ['claude-code', 'cursor'];

export function agentFrontmatter(tool, model, effort) {
  const effortText = typeof effort === 'string' && effort.length > 0 ? effort : null;
  if (tool === 'cursor') {
    const fold = effortText !== null && EFFORT_TOKEN.test(effortText) && !model.includes('[');
    return { model: fold ? `${model}[effort=${effortText}]` : model, effort: null };
  }
  return { model, effort: effortText };
}
