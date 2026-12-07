import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

export async function buildManifests(repoRoot) {
  const source = JSON.parse(await readFile(path.join(repoRoot, 'scripts/mcp-source.json'), 'utf8'));
  const withSchema = { $schema: MCP_SCHEMA, mcpServers: { agentflow: source.cursor } };
  const withoutSchema = { mcpServers: { agentflow: source.claude } };
  await writeFile(path.join(repoRoot, 'mcp.json'), JSON.stringify(withSchema, null, 2) + '\n');
  await writeFile(path.join(repoRoot, '.mcp.json'), JSON.stringify(withoutSchema, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  await buildManifests(root);
}
