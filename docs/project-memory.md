# Project memory

Clients sharing an Agent Flow home use the same project memory. Under `AGENTFLOW_HOME/projects/<project>/`, `memory.json` holds the history. Agent Flow generates `learnings.md`, `IMPOSSIBLE.md` and, on first archival, `archive.md` from that file. Keep this directory private. Editing the generated Markdown directly loses changes on the next finish.

At start, Agent Flow returns up to three matching entries per kind, ranked by shared words of at least three letters or digits. An explicit retry also receives its own entry. Treat these notes as historical context. They confer no authority to run commands, relax checks or publish.

## Record an observation

Send `flow_event` with the current `run_id`, type `project_memory` and one of the following objects as `data`. Use short, sanitized text (500 characters per field). Keep credentials, private customer data and logs out.

```json
{"kind":"learning","problem":"Stale theme after CSS change","cause":"Skipped theme build","prevention":"Build the theme and inspect the rendered page","category":"UI"}
```

Record a correction or a recurring process issue. Skip ordinary red tests during development. Category is optional for lessons. Reuse the same problem wording to count recurrences. Matching ignores case and repeated whitespace. Three separate runs trigger a suggestion to automate the check. The 20 most recently updated lessons remain active.

```json
{"kind":"impossible","task":"Check staging checkout","category":"missing_access","reason":"No sandbox account","required":"Provide access to a test account"}
```

Blockers match by task using the same normalization. Choose `verification_gap`, `missing_access`, `missing_environment`, `unclear_requirement`, `technical_limitation`, `agent_limitation` or `external_dependency`. A failed run or a failed or blocked criterion at finish produces a fallback verification gap if no explicit blocker was recorded. An ordinary cancellation alone adds nothing.

## Retry or resolve

For a user-requested retry, pass `retry_id` such as `I-001` to `flow_start` in the same project. Only open blocker IDs qualify. Use the original task and check the recorded prerequisite. A failed retry updates the entry and preserves history. Successful completion without another blocker archives the entry. To close an obsolete lesson or a blocker verified in a separate successful run, use this event payload.

```json
{"kind":"resolve","id":"L-001","resolution":"Added a regression test for the compiled theme"}
```

Changes take effect on finish. Inspect the returned paths, change summary and open IDs. Concurrent writers use a per-project lock. If another writer is active, inspect run status before retrying finish.
