import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

// Claude Code gets the server inline in .claude-plugin/plugin.json, not from a root .mcp.json:
// a root .mcp.json is also the project MCP config of whoever runs Claude Code inside this repo,
// where ${CLAUDE_PLUGIN_ROOT} is unset and the server cannot start.
export async function buildManifests(repoRoot) {
  const source = JSON.parse(await readFile(path.join(repoRoot, 'scripts/mcp-source.json'), 'utf8'));
  const cursorMcp = { $schema: MCP_SCHEMA, mcpServers: { agentflow: source.cursor } };
  await writeFile(path.join(repoRoot, 'mcp.json'), JSON.stringify(cursorMcp, null, 2) + '\n');

  const claudeManifestPath = path.join(repoRoot, '.claude-plugin/plugin.json');
  const claudeManifest = JSON.parse(await readFile(claudeManifestPath, 'utf8'));
  claudeManifest.mcpServers = { agentflow: source.claude };
  await writeFile(claudeManifestPath, JSON.stringify(claudeManifest, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  await buildManifests(root);
}
