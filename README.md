# agent-flow-preview

A plugin for Claude Code and Cursor that guides an AI coding agent through a staged flow —
Context, Plan, Implementation, Tests, Fix, Review, Summary — and shows the run
live in your browser. An MCP server (`agentflow`) decides which stage comes
next, routes each stage to a model tier (for example tests on a cheap model,
planning on a strong one), escalates after failures, and records every run as
a JSON file on your machine. The board shows where the agent is, how long each
stage took, and how much of that was waiting for you.

![The board in light theme](docs/images/board-light.png)

<details>
<summary>Dark theme</summary>

![The board in dark theme](docs/images/board-dark.png)

</details>

**Status: alpha (0.2.0).** Claude Code and Cursor (local install). Interfaces and file formats may
change.

## Requirements

- Node.js 20 or newer (`node` on your `PATH`; the host starts the server with it)
- Cursor or Claude Code

## Install in Cursor

Local install is a copy into Cursor's local plugins folder. A symlink that points outside that folder is not loaded.

```sh
git clone https://github.com/AgaricPL/agent-flow-preview
cd agent-flow-preview
npm run sync:cursor
```

Reload the Cursor window. Local plugins must be allowed. The copy lands in `~/.cursor/plugins/local/agent-flow-preview/` (`%USERPROFILE%\.cursor\plugins\local\agent-flow-preview\` on Windows). `CURSOR_CONFIG_DIR` overrides the `.cursor` folder for AgentFlow only; Cursor itself does not read that variable.

Per-stage models stay on the session model until you name real model ids. Use the ids Cursor shows for subagents:

```yaml
tools:
  cursor:
    models: { high: <model id>, mid: <model id>, low: <model id> }
```

Put that in `~/.agentflow/settings.yaml`, then from the plugin folder run `node dist/cli/agentflow.js doctor --fix` and start a new Cursor session. Run the flow with `/agent-flow-preview`.

## Install in Claude Code

### From GitHub (marketplace)

The repository is its own plugin marketplace (named `agent-flow-preview`). In
a Claude Code session, add the marketplace, then install the plugin from it:

```text
/plugin marketplace add https://github.com/AgaricPL/agent-flow-preview
/plugin install agent-flow-preview@agent-flow-preview
```

The second command has the form `/plugin install <plugin>@<marketplace>`.
Choose a scope when asked, then run `/reload-plugins` if Claude Code tells you
to. See the Claude Code docs on installing plugins and adding marketplaces for
details.

No `npm install` is needed: the MCP server and the CLI ship as self-contained
bundles (`dist/server/main.js`, `dist/cli/agentflow.js`) with all dependencies
included, next to the prebuilt board in `dist/web/`.

### Local development

```sh
git clone https://github.com/AgaricPL/agent-flow-preview
cd agent-flow-preview
npm ci
```

After changing code in `server/` or `cli/`, rebuild the bundles with
`npm run build:server`; after changing `web/src/`, run `npm run build:web`.
The built files in `dist/` are committed, and CI checks that they match the
sources.

Then start Claude Code in any project with the plugin loaded for that session:

```sh
claude --plugin-dir /path/to/agent-flow-preview
```

Check the setup with the CLI (from the plugin folder):

```sh
node dist/cli/agentflow.js doctor        # paths, settings, subagent files, board
node dist/cli/agentflow.js doctor --fix  # regenerate Claude Code and Cursor subagent files
node dist/cli/agentflow.js open          # start or reuse the board and open it
node dist/cli/agentflow.js update        # git pull the clone, then refresh the Cursor plugin and skill
```

If you install the package globally (`npm install -g .`), the same commands are
available as `agentflow doctor`, `agentflow open` and `agentflow update`.

## Usage

In Cursor, run the skill and describe the task:

```text
/agent-flow-preview Fix the pagination on the orders list
```

Claude Code namespaces a plugin skill, so the same command there is
`/agent-flow-preview:agent-flow-preview`.

The agent may also pick the skill on its own when you ask it to implement a
change or fix a bug. It:

1. calls `flow_start`, opens the board once (in Cursor, in the IDE browser;
   in Claude Code, in the system browser) and prints the URL
   (a second session reuses the same board; it does not open another tab);
2. works stage by stage, asking `flow_step` for the next one;
3. may hand a stage to a subagent on the configured model (the agent decides);
4. asks open questions in one batch during Plan;
5. checks its own work while implementing, adds tests for the change, and
   runs the whole test suite once in the Tests stage;
6. finishes with `flow_finish` after the end of the flow and writes a short
   summary in the chat.

On the first run the plugin writes the subagent files
`~/.claude/agents/agentflow-{high,mid,low}.md`. Claude Code loads subagents at
session start, so per-stage model routing begins with your next session; until
then all stages run on the current model.

If the board or the MCP server fails, the agent keeps working in the same
stage order without the board. The board never blocks the work.

The board runs in its own process. Closing the agent session disconnects MCP
and leaves the page up. The board exits about 15 seconds after the last page
closes (long enough to refresh) and after 30 minutes if the page was never
opened. Each transition is appended to the run log and shown on the board
under Log.

### Finishing, reminders and resuming

- `flow_finish` with status `done` is refused while a stage is still open.
  The error lists the stages left to report (`flow_step` with `done` or
  `skipped`); `failed` and `aborted` still close the run at once. With
  `remaining: "unreported"` (or `"skipped"`) the open stage and the rest of
  the flow are marked that way on the board, never as done.
- After a stop (`Stopped — needs you` or the loop guard), `flow_step`, `iteration_start` and
  `flow_finish` with `done` are refused (`flow_stopped`): the agent tells
  you why and finishes with `failed`. Continue in a new run. A `flow_step`
  whose `step` is not a stage of the flow is refused (`unknown_step`) and
  changes nothing.
- Every `flow_event` answer (including `note` and `deviation`) carries
  `current_step`, `step_started_at` and `expected_next`, for example
  `flow_step step=impl`. A note on a stage open longer than
  `options.stale_after_minutes` (default 30) adds a warning: a note does not
  advance the flow.
- `flow_status` returns `current`, `expected_next`, `pending` (the stages
  still to report) and every stage of the flow with its status (`pending`
  when not reached). The skill calls it first after the context was
  summarized or a session resumed.
- A gap between two calls of a run longer than `options.idle_minutes`
  (default 10, `0` turns it off) counts as work for its first
  `idle_minutes` and as idle for the rest, so time spent waiting for you
  between turns is not shown as the agent's work.

### Iterations

One request can need several branches and pull requests. Each one is an
iteration: `flow_event` with `type: "iteration_start"` and
`data: { name, branch }` runs the flow again from the flow's
`iterate_from` stage (Implementation in the default flow), and
`flow_step` takes an optional `iteration` that must match the active one.
The first `iteration_start` may come before Implementation (stages are
tagged from `iterate_from` on); later ones come after the end of the
previous iteration, and gate variables such as `tests.result` start empty
again. If the first pass already ended untagged, `data.previous`
(`{ name, branch }`, default name `1`) names it. The board shows a tab per iteration
with its time, test result and pull request link.

### The default flow

Context → Plan (high) → Git preparation → Implementation (your session) →
Tests (low) → Tests passed? → Fix (mid, then high; at most 2 attempts) →
Review (mid) → Summary → Commit → Pull request. Set `enabled: false` on a
step in `~/.agentflow/settings.yaml` (`flow.agent-flow-preview.steps`) or
`<project>/.agentflow/agent-flow-preview.yaml` to turn it off. The board hides disabled
stages unless you tick "Show disabled". The flow is defined in
`skills/agent-flow-preview/flow.yaml`.

`agentflow update` (alias `upgrade`) runs `git pull --ff-only` in the clone
recorded at `~/.agentflow/source.json`, then copies the plugin and the skill
into Cursor's local plugins folder. Reload the Cursor window afterwards.
Claude Code updates from the marketplace instead.

## Where files live

`~` is your home folder (`%USERPROFILE%` on Windows), so `~/.agentflow/` is
`%USERPROFILE%\.agentflow\` on Windows.

| What | Where | Written by | On plugin update |
|---|---|---|---|
| Plugin code (Claude Code) | `~/.claude/plugins/…/agent-flow-preview/` | Claude Code | replaced |
| Plugin code (Cursor) | `~/.cursor/plugins/local/agent-flow-preview/` | `npm run sync:cursor` | replaced on the next sync |
| Global settings | `~/.agentflow/settings.yaml` | you | not touched |
| Runs | `~/.agentflow/runs/<project>/<run-id>.json` | server | not touched |
| Run log | `~/.agentflow/runs/<project>/<run-id>.log` | server | not touched |
| Board server state | `~/.agentflow/server.json` | server | not touched |
| Server log | `~/.agentflow/server.log` | server | not touched |
| Project overrides | `<project>/.agentflow/agent-flow-preview.yaml`, `<project>/.agentflow/settings.yaml` | you | not touched |
| Generated subagents | `~/.claude/agents/agentflow-*.md`, `~/.cursor/agents/agentflow-*.md` | server (generator) | regenerated from settings |

- Set `AGENTFLOW_HOME` to move `~/.agentflow/` elsewhere. The Claude Code
  folder is `CLAUDE_CONFIG_DIR` if set, otherwise `~/.claude`. The Cursor
  folder is `CURSOR_CONFIG_DIR` if set, otherwise `~/.cursor` (AgentFlow uses
  that variable; Cursor does not). Paths are never hard-coded; `agentflow doctor`
  shows the detected ones.
- From each tool folder the plugin only writes `agents/agentflow-*.md`. These
  files contain the line
  `<!-- generated by agentflow — do not edit; change ~/.agentflow/settings.yaml -->`;
  a file with the same name but without that line is never overwritten. The
  plugin never reads `.credentials.json`, `history.jsonl`, `sessions/` or
  `projects/`.
- Runs are kept outside your project repositories, so they never end up in
  git. They are deleted after 60 days (`options.retention_days`).

## Settings

Global settings live in `~/.agentflow/settings.yaml`. Everything is optional;
missing values come from the plugin defaults. Example:

```yaml
version: 1

tools:
  claude-code:
    models: { high: opus, mid: sonnet, low: haiku }
    effort: { high: high }

flow:                       # merged with the default flow by step id
  agent-flow-preview:
    steps:
      verify: { tier: low }
      retries_left: { when: { var: attempt, lt: 2 } }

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

## Privacy and security

- The board server listens on `127.0.0.1` only (default port 8787). In this
  version the board is read-only; it accepts only `GET` requests. Requests
  whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` are
  refused, so other web pages cannot read run data through DNS rebinding.
- The plugin writes only to `~/.agentflow/`, `<project>/.agentflow/` and
  `agents/agentflow-*.md` in the Claude Code and Cursor folders.
- Nothing is written to your project repository except `.agentflow/`, and only
  if you create project overrides there. Commit that folder on purpose or add
  it to `.gitignore`.
- Commands are stored in short form in run files, and secret-like values
  (`token=`, `password=`, API keys) are masked.
- No telemetry and no outbound network connections.

## License

MIT. See [`LICENSE`](LICENSE). Third-party components, including `elkjs`
(EPL-2.0) used for the board layout, are listed in [`NOTICE`](NOTICE).

## Roadmap

| Phase | Scope |
|---|---|
| 1. Core + Claude Code | MCP server, flow validation, settings layers, runs on disk, run board with detail panel, `agent-flow-preview` skill, per-tier subagents, escalation |
| 2. Cursor (this release) | Cursor manifest and subagent generator, local install |
| 3. Timing and questions | Question batch UI, approval hooks for Claude Code, notifications, "no signal" detection |
| 4. Settings and statistics | Settings view with layers, run history, stage statistics |
| 5. Editor | Visual flow editor on the board, saving project overrides |
| 6. `end` | Improvement proposals based on run data, applied after your approval |
| 7. Extensions | Splitting work into smaller batches, more tools, npm package, remote access |
