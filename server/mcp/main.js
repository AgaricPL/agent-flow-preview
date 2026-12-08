#!/usr/bin/env node
// MCP stdio entry: registers the five agentflow tools.
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTools, schemas, descriptions } from './tools.js';
import { agentflowHome, findPluginRoot } from '../paths.js';

const pluginRoot = findPluginRoot(import.meta.url);
const home = agentflowHome(process.env);

function log(kind, err) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const text = err?.stack ?? String(err);
    fs.appendFileSync(path.join(home, 'server.log'), `${new Date().toISOString()} ${kind}: ${text}\n`);
  } catch { /* logging is best effort */ }
}

// Never let a stray error kill the server while the agent is connected.
process.on('uncaughtException', (e) => log('uncaughtException', e));
process.on('unhandledRejection', (e) => log('unhandledRejection', e));

let version = '0.0.0';
try { version = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8')).version; } catch { /* keep default */ }

const tools = createTools({ pluginRoot, env: process.env });
const server = new McpServer({ name: 'agentflow', version });

for (const name of Object.keys(schemas)) {
  server.registerTool(name, { description: descriptions[name], inputSchema: schemas[name] }, async (input) => {
    const result = await tools[name](input);
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  });
}

// This process ends with the agent's stdio connection. The board is a separate
// process and stays up until its page is closed.
const exit = () => { log('mcp', 'disconnected'); process.exit(0); };
process.stdin.on('end', exit);
process.stdin.on('close', exit);

await server.connect(new StdioServerTransport());
