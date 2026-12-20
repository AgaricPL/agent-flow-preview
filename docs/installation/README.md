# Install and update Agent Flow Preview

Use a trusted, permanent checkout on the machine that runs the clients. The Codex server and local Claude marketplace reference it by absolute path. Keep that checkout on the release branch. Use a separate worktree for development.

Run the commands below from the checkout in PowerShell. Node.js 20+ and Git must be on PATH. The bundled CLI, MCP server and board are ready to use after cloning.

```powershell
git clone https://github.com/AgaricPL/agent-flow-preview
Set-Location agent-flow-preview
node dist/cli/agentflow.js version
node dist/cli/agentflow.js install
node dist/cli/agentflow.js doctor
```

With no target, `install` checks for existing client profile directories and attempts setup for the clients it finds. To choose only one client family, run the matching command below instead. `install all` requests all three families even on a fresh machine. Setup continues across independent clients and exits with an error if any requested setup fails. Review the output before retrying.

| Client | Install from the checkout | Update | Invoke in a new local session |
| --- | --- | --- | --- |
| Codex CLI | `node dist/cli/agentflow.js install codex` | `node dist/cli/agentflow.js update codex` | `$agent-flow-preview` |
| Codex Desktop | Same Codex setup | Same Codex update | Select the skill via `$` |
| Claude Code CLI | `node dist/cli/agentflow.js install claude` | `node dist/cli/agentflow.js update claude` | `/agent-flow-preview:agent-flow-preview` |
| Claude Desktop | Same Claude setup | Same Claude update | Choose Code, local session, then the plugin skill |
| Cursor IDE | `node dist/cli/agentflow.js install cursor` | `node dist/cli/agentflow.js update cursor` | `/agent-flow-preview` |
| Cursor CLI | Same Cursor setup | Same Cursor update | Select the skill via `/` or ask for it by name |

Both members of a pair use one installation when they share the same local profile. The aliases `codex-cli`, `codex-desktop`, `claude-code`, `claude-desktop`, `cursor-ide` and `cursor-cli` target their respective family. For WSL or SSH, check where the agent actually runs and where its configuration lives. A Windows install cannot make a separate remote checkout or remote MCP process available automatically.

## Updating all installed integrations

```powershell
node dist/cli/agentflow.js update
node dist/cli/agentflow.js version
```

`update` checks for uncommitted changes, pulls the checkout's tracked branch once with `git pull --ff-only`, then refreshes installed integrations. Supplying a target also installs it if missing. The checkout is shared, so the linked skill and any MCP process started from it see the new code even when you refresh just one target. Restart open clients. `install` reapplies the current checkout without pulling.

`version` and `doctor` report the checkout and integration versions they can find. A version match only confirms files or registration. Verify the skill and the `agentflow` tools in each client after reloading. The CLI records the source checkout in `~/.agentflow/source.json`. Global settings, run history, reports and client approval policies are separate from the plugin.

## Codex CLI and Desktop

The installer links `~/.agents/skills/agent-flow-preview` to the canonical skill using a Windows junction or a directory symlink. If the OS denies links, it stores a managed copy of `SKILL.md` and checks for local edits before replacing it. The MCP server reads the flow from the checkout. The installer uses `codex mcp list --json` and adds the `agentflow` stdio server only when missing. A different or disabled entry requires manual review.

If the Codex CLI is unavailable, use Codex MCP settings to add a stdio server called `agentflow`, command `node`, with the absolute path to `dist/server/main.js` as its sole argument. With a CLI available later, use this equivalent command only for a **missing** entry.

```powershell
codex mcp add agentflow -- node (Resolve-Path .\dist\server\main.js).Path
```

For manual skill setup, first check both `~/.agents/skills` and the older `~/.codex/skills` for conflicting installations. With neither present, link the folder once from PowerShell.

```powershell
$skills = Join-Path $HOME '.agents\skills'
New-Item -ItemType Directory -Force -Path $skills
New-Item -ItemType Junction -Path (Join-Path $skills 'agent-flow-preview') -Target (Resolve-Path .\skills\agent-flow-preview).Path
```

Restart Codex, check `/mcp` and type `$agent-flow-preview`. See [Codex skills](https://developers.openai.com/codex/skills/) and [MCP configuration](https://developers.openai.com/codex/mcp/).

## Claude Code CLI and Claude Desktop

For a session-only preview before a GitHub marketplace release, start `claude --plugin-dir "C:\path\to\agent-flow-preview"` from the target project. The CLI can show both an inline and a marketplace copy. Use an isolated test profile or disable the older copy for the preview to avoid duplicate tools. This command does not upgrade the persistent plugin. After merge, update the tracked checkout on main and run `node dist/cli/agentflow.js update claude` from it.

The installer uses the `claude` CLI to inspect installed plugins and marketplaces. A fresh setup registers this checkout as a local marketplace and installs one user-scoped plugin. An existing official GitHub marketplace keeps its source. Its published release can lag behind a development checkout. A disabled plugin, another scope or an unfamiliar source requires review in `/plugin`.

For manual setup, add the marketplace once and install the plugin from it in Claude Code. Skip a step if already present.

```text
/plugin marketplace add https://github.com/AgaricPL/agent-flow-preview
/plugin install agent-flow-preview@agent-flow-preview
```

To update manually, refresh that marketplace, select the plugin under Installed and choose Update now. Run `/reload-plugins` or start a new local session. In Desktop, use the Code tab with the local project folder. Account skills in Cowork and legacy Chat have different access to local tools. See [Claude Code Desktop](https://code.claude.com/docs/en/desktop) and [Claude plugins](https://support.claude.com/en/articles/13837440-use-plugins-in-claude).

## Cursor IDE and CLI

The installer copies the plugin, skill and MCP entry together to `~/.cursor/plugins/local/agent-flow-preview`. Keep custom settings outside that directory. Existing standalone skills, custom files or links there may prevent a safe refresh. Use the same profile for both clients and allow local plugin imports in Cursor. Reload the IDE window and restart the CLI. Check the plugin list and MCP tools in both.

If a client cannot see the plugin, check its version, local plugin policy and profile directory before adding another copy. Cursor may also import integrations from other tools. Disable duplicate imports in the client. The manual local sync command `npm run sync:cursor` remains available from the checkout. See [Cursor plugins](https://cursor.com/docs/plugins).
