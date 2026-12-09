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
Every tool returns JSON. `{ "ok": false, "error": ... }` means the call failed;
see Fallback.

## Start

1. Call `flow_start` with:
   - `title`: a short title of the task (a few words),
   - `project_dir`: the absolute path of the workspace root,
   - `tool`: `claude-code` in Claude Code, `cursor` in Cursor, otherwise `other`.
     In Cursor, stages stay on the session model until tools.cursor.models in ~/.agentflow/settings.yaml names real model ids; inherit writes no subagent file.
   - `task`: the user's request, verbatim or summarized.
2. Keep `run_id` for all later calls.
3. Open the board, then tell the user the URL in one line: `Board: <board_url>`
   (skip the line if `board_url` is null). In Cursor, when the result includes
   `open_board`, open `board_url` in the IDE browser in this same turn, before
   Context. Do not wait for the user to click. If that browser already shows
   this URL, do not open a second tab. In Claude Code the server opens the
   system browser; still print the line. The board stays up after this
   session ends. It exits about 15 seconds after the page is closed. Each
   transition is appended to `~/.agentflow/runs/<project>/<run-id>.log` and
   shown on the board under Log.
4. If `agents_reload_needed` is true, say once: "Per-stage model routing starts
   in your next session; this run uses the current model." Do not repeat it.
5. Continue with the returned `directive`.

## Loop

For each `directive`:

- `kind: "stage"` — do the stage `title` (`step` is its id):
  - If `subagent` is set (`agentflow-high`, `agentflow-mid`, `agentflow-low`),
    run that subagent. Give it the stage title, `instructions` (if any) and the
    context it needs: the task, relevant files, the plan, earlier findings, the
    failing output. It does not see this conversation.
  - If `subagent` is null, do the stage yourself in this session.
  - If `skill` is set, follow that skill for this stage.
  - `attempt` > 1 means a repeat (for example a second Fix): use what failed before.
- Then call `flow_step` with `run_id`, `step` (the directive's `step`), and:
  - `status`: `done`, `failed` or `skipped`,
  - `vars`: after Tests always `{"tests.result": "pass" | "fail"}` (if no
    automated tests apply, use the closest real check — build, lint, type
    check or a quick run — and say so in `summary`); after Plan always
    `{"plan.needs_answers": false}` once open questions are answered,
  - `summary`: one or two sentences on what the stage did,
  - `files`: `[{ "path", "change": "added" | "modified" | "deleted" }]`,
  - `commands`: short shell commands you ran (never secrets),
  - `model_used`: the model that ran the stage, if you know it.
- Follow the returned `directive`. Do not choose stages yourself.
- If the response has `stop`, tell the user why the flow stopped (for example
  the tests still fail after the allowed Fix attempts), then go to Finish.
- `kind: "end"` — the flow is complete; go to Finish.

What each default stage means:

- **Context:** gather everything relevant (see Rules 1 and 4).
- **Plan:** a short, concrete plan: files to change, approach, tests to run.
- **Implementation:** make the change following the plan.
- **Tests:** run the tests that cover the change; report the result honestly.
  Report the stage as `done` and put the outcome in `tests.result`.
- **Fix:** fix the cause of the failing tests, not the tests themselves
  (unless the test is wrong, and then say so).
- **Review:** review the diff for bugs, scope creep and repo conventions; run
  the full test suite if it is reasonable.
- **Summary:** prepare the final note (see Finish).
- **Git preparation / Commit / Pull request** (on by default): see Rules 5–6.
  Skip Commit and Pull request when the user said not to publish.

If you must leave the flow (skip a stage, go back, stop early), call
`flow_event` with `type: "deviation"` and `data: { "reason": "..." }`.

## Questions (Plan)

Ask all open questions at once, never one by one:

1. Collect every question from the Plan (yours or the subagent's) into one batch.
2. Call `flow_event` with `type: "question"`, `data: { "questions": [...] }`.
3. Ask the user the whole batch in one message and wait.
4. Call `flow_event` with `type: "answer"`, `data: { "answers": [...] }`
   (same order as the questions).
5. Resume the same Plan subagent with the answers if your tool supports
   resuming; otherwise run it again with the draft plan and the answers.
6. Report Plan with `flow_step` and `vars: {"plan.needs_answers": false}`.

## Approvals

Before a command you expect to need the user's approval, call `flow_event`
with `type: "approval_wait"`, `data: { "command": "<short command>" }`.
After it ran (or was refused), call `flow_event` with `type: "approval_done"`.
This lets the board separate waiting time from work time.

## Fallback

If the agentflow tools are missing, or any agentflow call fails or returns
`ok: false`, do not stop and do not retry in a loop. Say once: "The flow board
is unavailable; continuing without it." Then continue the work in this order,
starting from the stage you were in:

Context → Plan → Git preparation → Implementation → Tests → (Fix, at most 2
attempts, then Tests again) → Review → Summary → Commit → Pull request

Ask questions in one batch in Plan, follow the Rules, and end with the final
note from Finish. Do not call agentflow tools again in this task.

## Rules

1. **Gather all context:** the chat, pasted text, screenshots, project files,
   and the repo instructions (`AGENTS.md`, `CLAUDE.md`, contributing notes).
   Use all of it, not just one source.
2. **In doubt, ask** instead of guessing, via the question batch in Plan.
3. **Simplest solution** that works (KISS, YAGNI). Follow the repo's
   instructions and conventions.
4. **Do not dig through git history by default.** When the error and the code
   are clear, fix right away. Use history only when the cause is unclear or the
   user asks.
5. **Git preparation:** if this is not a git repo, or the working tree is already
   dirty, stop with `flow_finish` status `aborted` and tell the user. If the
   tree is clean, create a new branch from the default branch. Never commit on
   `main` or `master`.
6. **Commit, then push once, then create the pull request once.** If the user
   said not to publish, skip Commit and Pull request. If creating the PR fails,
   print the link to create it manually; do not retry. Put the PR URL in the
   stage summary.
7. **Tests:** first the scope touched by the change; the full suite in Review or
   before a commit. Run independent test groups in parallel (at most 3).
8. **Limit attempts:** at most 4 attempts per error signature. If a test run
   hangs once, do not run it again; mark it as unfixed.
9. **Report unfixed problems openly** in the summary and in `unfixed`.
10. **The board never blocks the work:** an agentflow error means continue
    (see Fallback).
11. **End with a short summary** (see Finish).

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

1. Call `flow_finish` with `run_id`, `status` (`done`, or `failed` if the flow
   stopped or problems remain that block the task, or `aborted` if the user
   cancelled), `summary` (a few sentences) and `unfixed` (one line per problem
   left; empty list if none).
2. Write the final note in the chat, short:
   - what changed and why,
   - files changed,
   - PR link, if any,
   - what failed or is unfixed,
   - what is left for the user.
