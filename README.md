# Agent Flow Preview 2.0

One coding skill, a local MCP server and a live dashboard for Claude, Cursor and Codex. Start a task with the intended outcome. Follow the goal, parallel work, evidence, review and GitHub delivery from the same board.

[Verification guide](docs/verification.md) · [Project memory and retry](docs/project-memory.md) · [Deferred stage 3 review after 30 tasks](docs/stage-3.md)

## Windows quick start

Requirements are Node.js 20.19+ or 22.12+, Git, an authenticated GitHub CLI for PRs, and a trusted checkout. The repository ships a bundled server, CLI and board. Use a separate development worktree if this checkout supplies your installed clients.

```powershell
git clone https://github.com/AgaricPL/agent-flow-preview
Set-Location agent-flow-preview
node dist/cli/agentflow.js install
node dist/cli/agentflow.js doctor
```

Restart each client after install or update. The current conversation may retain the previous tool list. The tables use `agentflow` as shorthand for `node dist/cli/agentflow.js` from this checkout. From another project use the absolute path to this CLI or a trusted installation on PATH.

| Local client | Install | Update | Start |
|---|---|---|---|
| Codex Desktop | `agentflow install codex` | `agentflow update codex` | Select `$agent-flow-preview` |
| Codex CLI | Shared Codex setup | Shared Codex update | `$agent-flow-preview` |
| Claude Code CLI | `agentflow install claude` | `agentflow update claude` | `/agent-flow-preview:agent-flow-preview` |
| Claude Desktop | Shared Claude plugin | Shared Claude update | Code tab, local session |
| Cursor IDE | `agentflow install cursor` | `agentflow update cursor` | `/agent-flow-preview` |
| Cursor CLI | Shared Cursor plugin | Shared Cursor update | Select from the slash menu |

`agentflow update` pulls the tracked branch and synchronizes installed families. `install` reapplies the current checkout. `version` checks versions. `doctor --fix` regenerates managed agent profiles. See [installation, manual setup and troubleshooting](docs/installation/README.md) for per-client details and profile restrictions. A GitHub marketplace can lag behind a local branch.

## How a task runs

1. **Git Check** runs from the project root. It checks tracked, staged and untracked changes, unfinished operations and the state of main. It fetches origin and updates clean main by fast-forward. Checkouts must already have a local main. A verified merge or matching squash merge can return directly to main.
2. **Previous work** waits for project review and tests on the exact SHA before a push. An open PR is reused. A pending PR returns its URL, switches to main and stops until the user explicitly continues. No implicit stashing, resets or force pushes. See [Git and permissions](docs/git-workflow.md).
3. **Goal and Plan** define observable criteria. For independent tasks the coordinator dispatches subagents where supported. Planned nodes, dependencies, progress, files, durations and available usage data come from reported events. The server cannot observe unreported work in another client.
4. **Implementation and verification** run on a feature branch. Stage the intended changes before `agentflow verify <run_id>`, which records the tree. The agent then executes project tests. Each criterion needs matching evidence and a passing JSON assertion. Failures in tests, evidence or review share four fix attempts. A fix clears the previous criterion results.
5. **Delivery** checks the tree again before committing and publishing. The CLI confirms the PR head on GitHub. Set `publish: false` on start to work locally.
6. **Agent Flow End** runs on completion, failure and cancellation. The final response includes the report, PR if published, outstanding issues and recommendations. Use `agentflow end <run_id>` to inspect metrics again.

## Dashboard and archive

Run `agentflow open` for the local board. Live shows the active graph, goal, timelines and details. History includes stopped runs. Features supports project, date, status, title, PR and branch filters. Insights aggregates metrics and recurring approvals. Settings displays effective machine options and archive size.

| Data | Default path under `%USERPROFILE%\.agentflow` | Retention |
|---|---|---|
| Run state and event log | `runs/<project>/<id>.json` and `.log` | 60 days by default |
| Portable report | `features/<project>/<id>/index.html` | Until removed manually |
| Goal, manifest and retrospective | Same folder as the report | Until removed manually |
| Screenshots, recordings and test results | Subfolders of the report | Until removed manually |
| Raw evidence | `staging/<project>/<id>` | Review and remove when no longer needed |

Open the report in a browser or copy its whole folder for offline use. The global `features.directory` setting moves future reports and changes which root the board lists. Copy existing archives separately before switching. `AGENTFLOW_HOME` moves the entire data root. A stop before implementation has only a run record. `agentflow report <run_id>` regenerates a finished report while the run still exists.

See [Playwright capture](docs/playwright.md) for the browser setup and local interaction scenarios. For UI work, inspect screenshots, verify actual outcomes and attach only successful proof. Use test data for recordings and traces. Review staged files for sensitive information before registering them.

## Settings

Global settings live in `~/.agentflow/settings.yaml`. Everything is optional;
missing values come from the plugin defaults. Example:

```yaml
version: 2

features: { directory: null } # e.g. 'D:/AgentFlow/Features'
agents: { max_parallel: 3 }
git: { auto_publish_previous: true }
publish: { enabled: true, draft: false }

tools:
  claude-code:
    models: { high: opus, mid: sonnet, low: haiku }
    effort: { high: high }

flow:                       # merged with the default flow by step id
  agent-flow-preview:
    steps:
      verify: { tier: low }
      retries_left: { when: { var: attempt, lt: 4 } }

options:
  split_tasks: false        # split work into smaller batches (planned)
  notifications: true
  port: 8787                # tries 8787–8796
  retention_days: 60
  stale_after_minutes: 30   # a note on a stage open longer than this warns
  idle_minutes: 10          # longer gaps between calls count as idle
```

Tiers are `high`, `mid`, `low` and `inherit` (the current session model).
Claude Code defaults: `high: opus` (effort `high`), `mid: sonnet`,
`low: haiku`.

Layers, from lowest to highest: plugin defaults, `~/.agentflow/settings.yaml`,
then the project's `<project>/.agentflow/settings.yaml` (options) and
`<project>/.agentflow/agent-flow-preview.yaml` (flow changes, merged by step id, for
example `steps: { verify: { tier: mid } }`). If a merged flow is invalid, the
plugin flow is used and a warning is reported. The tier-to-model mapping
(`tools.*`) is read only from the global file: a project may change the tier of
a stage, but never which model a tier uses. `options.port` and
`options.retention_days` are global only as well (one board and one runs folder
serve all projects); in a project file they are ignored with a warning.

Version 1 settings are still accepted. Machine-wide git, publish, features and agents settings cannot be overridden by a project. The default v2 flow adds Git Check, Goal, Evidence and review gates to the configured base graph. Keep the required stages and Context → Plan connection when overriding it.

## Development

```powershell
npm ci
npm run build:manifests
npm run build:server
npm run build:web
npm test
npm run check:private
npx playwright install chromium --only-shell
npm run test:e2e
node scripts/capture-smoke.js
```

Commit regenerated dist files alongside their sources. CI checks the bundles, clean installation and tests on Node 20 and 22. The browser test drives a real local board using scripted events, verifies three agents and live transitions, filters the archive and opens the offline report. It prints a temporary folder with screenshots and video.

## Privacy and limitations

The dashboard binds to loopback and checks the Host header. Keep the archive outside repositories and public directories. Git and the client installers contact their configured providers. Media stays local by default. Text masking is best effort. Only use trusted checkouts, local applications and client configurations. A successful test result is reported by the coordinator. The server checks proof files and hashes, but cannot independently infer what an image proves.

The protocol and CLI fallback are described in [the canonical skill](skills/agent-flow-preview/SKILL.md). Use one coordinator per run. A crashed writer can leave a sibling `.json.lock` file. Check for active writers before removing a stale lock.

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](NOTICE).
