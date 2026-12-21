# Stage 3 · Adaptive verification

**Backlog · deferred by decision.** Revisit after 30 real completed tasks using stages 1 and 2. At the next monthly review check sample size and record the decision here. Exclude demos, cancelled work and synthetic tests. No automatic changes to policy, permissions or deployment are planned.

## Review checklist

- [ ] Sample 30 reports and their corrections. Record the date range, project mix and missing observations. Compare similar tasks before and after the change where records exist.
- [ ] Count first-pass successes, user-requested corrections caused by defects, regressions, repeated lessons and blocked checks. Use tasks as denominator. Separate requirement changes from defects. Keep unknown values separate from zero.
- [ ] Compare median elapsed and active time, fix attempts, recorded token usage and cost by risk level. Keep local aggregates only. Inspect the most costly failures.
- [ ] Decide whether to pilot risk-based verification. Record the decision, sample size, rationale and next review here. Proceed only after approval.

## Proposed pilot

Light covers documentation, spelling and low-risk localized changes. Standard is the default for features, endpoints and bug fixes. Strict covers authentication, authorization, payments, migrations and critical production paths. Show the selected level and reason before implementation. Escalate mixed work to its highest risk. Always honor repository checks, explicit user requirements and permission boundaries.

| Check | Light | Standard | Strict |
| --- | --- | --- | --- |
| Goal, relevant memory, repository tests and applicable assertions | Required | Required | Required |
| Comparable screenshots for UI | Required | Required | Required |
| Failing regression first when feasible | For fixes | For fixes | For fixes |
| Edge cases and negative checks | As relevant | Required | Required |
| Pixel comparison for UI | Optional | Optional | Required |
| Independent QA | Off | By risk | Required |
| Authorized post-deploy smoke check | Off | By request | Required when a deployment is in scope |

## Independent QA and deployment

Give a fresh reviewer the original request, observable criteria and isolated test fixtures before showing the implementation summary. Require evidence for each finding. Keep the existing shared four-fix budget. Missing QA capacity must be visible. Never simulate a reviewer.

Only verify a deployment explicitly in scope. Confirm target environment and deployed revision first. Use read-only smoke tests, synthetic accounts, masked captures and a timeout. Record local and deployed results separately. Missing access means BLOCKED. Never trigger a deployment, rollback, charge or data mutation to obtain a result without authorization.

## Dashboard and decision

Show a rolling 30-day view with counts, denominators, first-pass rate, corrections, regressions, verification gaps, active blockers, lessons added/resolved and time/cost distributions. Link aggregates to local reports. Let users filter by project and risk. Define acceptable overhead and quality targets before the pilot. Compare equivalent samples and retain the simpler workflow if corrections do not fall enough to justify the extra time. Provide a switch to return to stages 1 and 2 without weakening mandatory checks.

Decision log remains open pending evidence.
