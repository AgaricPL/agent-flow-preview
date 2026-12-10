---
name: agent-flow-preview
description: Use when implementing a change or fixing a bug and the work should follow a visible, staged flow (Context, Plan, Implementation, Tests, Fix, Review, Summary) shown live on the Agent Flow Preview board.
---

# agent-flow-preview

You work through a staged flow. The agentflow MCP server decides the next
stage; you do the work and report back. The board in the browser shows the
run live. The board is a helper: it must never block or slow the real work.

Tools (from the `agentflow` MCP server; your tool may show them with a server
prefix): `flow_start`, `flow_step`, `flow_event`, `flow_finish`, `flow_status`.
Every tool returns JSON. `{ "ok": false, "error": ... }` means the call failed.
A refusal such as `flow_incomplete`, `flow_stopped`, `unknown_step` or
`iteration_in_progress` says in
`message` what to do; do that. For any other failure, see Fallback.

## Start

1. Call `flow_start` with:
   - `title`: a short title of the task (a few words),
   - `project_dir`: the absolute path of the workspace root,
   - `tool`: `claude-code` in Claude Code, `cursor` in Cursor, otherwise `other`.
     In Cursor, stages stay on the session model until tools.cursor.models in ~/.agentflow/settings.yaml names real model ids; inherit writes no subagent file.
   - `task`: the user's request, verbatim or summarized.
2. Keep `run_id` for all later calls.
3. Tell the user the board URL in one line: `Board: <board_url>` (skip it if
   `board_url` is null). In Cursor, when the result includes `open_board`, open
   `board_url` in the IDE browser in this same turn, unless it already shows
   that URL. In Claude Code the server opens the system browser.
4. If `agents_reload_needed` is true, say once: "Per-stage model routing starts
   in your next session; this run uses the current model."
5. Continue with the returned `directive`.

## Loop

For each `directive`:

- `kind: "stage"`: do the stage `title` (`step` is its id). Follow its
  `instructions` and, if set, its `skill`. `attempt` > 1 means a repeat (for
  example a second Fix): use what failed before.
- `subagent` (`agentflow-high`, `agentflow-mid`, `agentflow-low`) names a
  subagent that runs on the stage's model tier. You decide whether to use it,
  or any other subagent: delegate when it helps (separable work, a cheaper
  model for routine work, fresh eyes for a review) and give it the context it
  needs, since it does not see this conversation. Otherwise do the stage
  yourself.
- Then call `flow_step` with `run_id`, `step` (the directive's `step`), and:
  - `status`: `done`, `failed` or `skipped`,
  - `vars`: after Tests always `{"tests.result": "pass" | "fail"}`; after Plan
    `{"plan.needs_answers": false}` once open questions are answered,
  - `summary`: one or two sentences on what the stage did,
  - `files`: `[{ "path", "change": "added" | "modified" | "deleted" }]`,
  - `commands`: short shell commands you ran (never secrets),
  - `model_used`: the model that ran the stage, if you know it,
  - `iteration`: the iteration name, when the run has iterations.
- Follow the returned `directive`. The server chooses the stages.
- If the response has `stop`, tell the user why the flow stopped, then Finish.
- `kind: "end"` without `stop`: start the next iteration if one is
  planned (see Iterations), otherwise Finish.

Every stage is reported with `flow_step`, even one you did long ago. A `note`
records progress but does not advance the flow. Each `flow_event` answer
carries `current_step` and `expected_next` (for example
`flow_step step=impl`): that is the call the board is waiting for.

What each default stage means:

- **Context:** gather what is relevant: the chat, pasted text, screenshots,
  project files and the repo instructions (`AGENTS.md`, `CLAUDE.md`).
- **Plan:** a short, concrete plan. Ask open questions in one batch (see
  Questions).
- **Implementation:** make the change. Check your own work as you go, in
  whatever way fits (run the code, a quick test, a screenshot of a page). Add
  or update automated tests for the change, so the suite covers it later.
- **Tests:** once the changes are done, run the project's whole test suite
  once. If the project has no automated tests, use the closest real check
  (build, lint, type check) and say so in `summary`. Report the stage as
  `done` with the outcome in `tests.result`; a `fail` leads to Fix.
- **Fix:** fix the cause of the failures, not the tests (unless a test is
  wrong; then say so).
- **Review:** review the diff for bugs, scope creep and repo conventions.
- **Summary:** prepare the final note (see Finish).
- **Git preparation / Commit / Pull request:** see Rules. Skip Commit and Pull
  request (report them `skipped`) when the user said not to publish.

To leave the flow on purpose (go back, stop early), call `flow_event` with
`type: "deviation"` and `data: { "reason": "..." }`, then still report the
stages with `flow_step`.

## Iterations

When one request turns into several branches and pull requests (for example
A, B and C), each one is an iteration with its own stages on the board:

1. Before the first one's Implementation, call `flow_event` with
   `type: "iteration_start"` and `data: { "name": "A", "branch": "<branch>" }`.
2. Run the stages as usual and pass `iteration: "A"` on each `flow_step`.
3. At the `end` directive, call `iteration_start` for the next one (create
   its branch first, as in Git preparation). The answer gives a new `directive`, from
   Implementation again.
4. After the last iteration's `end` directive, Finish.

If the split becomes clear only after the first pull request, start the
second iteration at the `end` directive with
`data: { "name": "B", "branch": "...", "previous": { "name": "A", "branch": "..." } }`:
the pass already done is named A.

No deviation is needed for this.

## Resume

After the context was summarized, or when a session resumes a task, call
`flow_status` with the `run_id` before anything else. Continue from `current`
(`expected_next` says the call to make; `pending` lists the stages still to
report). If the `run_id` is lost, continue without the board (Fallback).

## Questions (Plan)

Ask all open questions at once, never one by one:

1. Call `flow_event` with `type: "question"`, `data: { "questions": [...] }`.
2. Ask the user the whole batch in one message and wait.
3. Call `flow_event` with `type: "answer"`, `data: { "answers": [...] }`
   (same order as the questions).
4. Report Plan with `flow_step` and `vars: {"plan.needs_answers": false}`.

## Approvals

Before a command you expect to need the user's approval, call `flow_event`
with `type: "approval_wait"`, `data: { "command": "<short command>" }`.
After it ran (or was refused), call `flow_event` with `type: "approval_done"`.
This lets the board separate waiting time from work time.

## Fallback

If the agentflow tools are missing, or a call fails for a reason other than a
refusal that says what to do, do not stop and do not retry in a loop. Say
once: "The flow board is unavailable; continuing without it." Then continue
the work in this order, from the stage you were in:

Context → Plan → Git preparation → Implementation → Tests → (Fix, at most 2
attempts, then Tests again) → Review → Summary → Commit → Pull request

Ask questions in one batch in Plan, follow the Rules, and end with the final
note from Finish. Do not call agentflow tools again in this task.

## Rules

1. **In doubt, ask** instead of guessing, via the question batch in Plan.
2. **Simplest solution** that works. Follow the repo's instructions and
   conventions.
3. **Git preparation:** if this is not a git repo, or the working tree is
   already dirty, stop with `flow_finish` status `aborted` and tell the user.
   If the tree is clean, create a new branch from the default branch. Never
   commit on `main` or `master`.
4. **Commit, then push once, then create the pull request once.** If creating
   the PR fails, print the link to create it manually. Put the PR URL in the
   stage summary.
5. **Report unfixed problems openly** in the summary and in `unfixed`.
6. **The board never blocks the work:** an agentflow error means continue
   (see Fallback).

## Where to change the flow

The default flow is `skills/agent-flow-preview/flow.yaml` in this plugin. Override steps
by id in `~/.agentflow/settings.yaml` under `flow.agent-flow-preview.steps`, or in
`<project>/.agentflow/agent-flow-preview.yaml` (this file wins). A file or key
still named `dev-loop` is read when the new name is absent. Example:
`steps: { pull_request: { enabled: false } }`. `agentflow doctor` prints the
same paths. `agentflow update` (alias `upgrade`) pulls the git checkout and
refreshes the Cursor plugin, including this skill. Reload the Cursor window
afterwards.

## Finish

1. Call `flow_finish` only after the `end` directive, or with status `failed`
   (the flow stopped, or problems remain that block the task) or `aborted`
   (the user cancelled). After a `stop`, finish with `failed`. Send `run_id`, `status`, `summary` (a few sentences)
   and `unfixed` (one line per problem left; empty list if none).
   `status: "done"` while a stage is still open is refused with the list of
   remaining stages: report each with `flow_step` (`done` or `skipped`). Only
   when they really cannot be reported, pass `remaining: "unreported"`.
2. Write the final note in the chat, short:
   - what changed and why,
   - files changed,
   - PR link, if any,
   - what failed or is unfixed,
   - what is left for the user.
