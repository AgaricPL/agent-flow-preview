# Git workflow and permissions

Start in a trusted project root with a local main branch tracking origin/main. The CLI uses Git and GitHub CLI from PATH. Verify the origin and use gh auth status before relying on PR publication.

| Command | Effect |
|---|---|
| `agentflow git check` | Inspects the current branch, fetches origin and switches a clean checkout to updated main when safe. Exit 2 is a deliberate stop. |
| `agentflow git check --local` | Prevents publication of previous work. Still updates main when possible. |
| `agentflow git check --reviewed <full-sha>` | Attests that repository checks and the security review passed for the exact previous revision. Can push and create a PR ready for review by default. |
| `agentflow git check --continue` | Resumes after the user explicitly accepts the pending PR. Combine with --reviewed when appropriate. |
| `agentflow verify <run_id>` | Stores the staged tree at the tests stage. Run the project tests after this command. |
| `agentflow git commit <run_id> "feat: change"` | Checks proof, review and staged contents before committing. |
| `agentflow git publish <run_id>` | Pushes the checked SHA, reuses an open same-repository PR or creates one, then records the verified GitHub URL. |

Dirty files, unfinished merges, unexpected remotes, remote divergence, missing authentication, locked worktrees and ambiguous PR states require resolution before continuing. On a partial network failure check the current branch, remote SHA and PR before retrying. Never repeat a successful commit. A matching merged PR is accepted only when the associated merge commit is in origin/main. A pending stop is stored under the local Agent Flow home.

## Reduce interruptions

Review Insights after several runs. Look for repetitions on an unchanged revision. Keep a single coordinator responsible for repository checks. Run tests once per revision when the project allows it. Use the same CLI location in all clients.

For Codex review approval suggestions for a fixed CLI path and specific operation. In Claude Code review the project's permissions. In Cursor review the terminal allowlist. Check what each client matches before saving a rule. Prefer a narrow read-only command such as listing the current branch. Never allow broad shells, arbitrary Node scripts, all Git operations, all MCP tools or privileged command prefixes just to suppress prompts. Git Check itself can switch branches. Commit and publish are separate authorizations.

The automatic retrospective records reported actions and waiting time. It does not modify client permissions. The CLI fallback reads a JSON object from stdin, e.g. `'{"run_id":"project/id"}' | node dist/cli/agentflow.js flow flow_status` in PowerShell.
