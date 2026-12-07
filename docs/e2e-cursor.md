# Cursor end-to-end check

Status: not yet run.

Run this on Windows after `feat/cursor` is installed locally. Paths use `%USERPROFILE%`.

1. From the clone, run `npm run sync:cursor`, then reload the Cursor window.
2. Customize shows the local plugin `agent-flow-preview` and the `agentflow` MCP server.
3. In a sample project, run `/agent-flow-preview:dev-loop` on a small change with one failing test.
4. With default settings, the board opens once, Plan's subagent is empty, and the run warns that cursor tiers are inherit.
5. Set `tools.cursor.models` in `%USERPROFILE%\.agentflow\settings.yaml` to three real model ids, run `node dist/cli/agentflow.js doctor --fix`, and start a new Cursor session.
6. Tests show the low model, the first failure shows Fix on the mid model, files exist only in `%USERPROFILE%\.cursor\agents\agentflow-*.md`, and `%USERPROFILE%\.claude\agents\` is unchanged if it already had Claude files.
7. A second session does not open a second browser tab.
