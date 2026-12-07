// Bundles the MCP server and the CLI into single ESM files with all
// dependencies inlined, so a marketplace install works without npm install.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Bundled CommonJS dependencies (ajv) call require() for Node built-ins.
const banner = "import { createRequire as __afpCreateRequire } from 'node:module';\n" +
  'const require = __afpCreateRequire(import.meta.url);';

export const targets = [
  { entry: 'server/mcp/main.js', out: 'dist/server/main.js' },
  { entry: 'cli/agentflow.js', out: 'dist/cli/agentflow.js' },
];

export async function buildServer(repoRoot = root) {
  for (const t of targets) {
    await build({
      entryPoints: [path.join(repoRoot, t.entry)],
      outfile: path.join(repoRoot, t.out),
      bundle: true,
      platform: 'node',
      target: 'node20',
      format: 'esm',
      banner: { js: banner },
      legalComments: 'eof',
      logLevel: 'warning',
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildServer();
}
