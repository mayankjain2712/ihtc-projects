# AI PR review quality gate

The review workflow turns a PR into one of four statuses. It never approves or merges: independent human approval stays mandatory.

## Status and exit codes

Precedence is FAIL > INCOMPLETE > PASS_WITH_WARNINGS > PASS.

| Status | Exit | Triggers |
|---|---|---|
| FAIL | 1 | confirmed BLOCKER; critical security violation (a security-agent blocker or a configured rule id); failed mandatory CI |
| INCOMPLETE | 2 | required agent failed after retries; mandatory evidence missing; required CI pending or unavailable; incomplete diff or SHA mismatch; mock or stale review |
| PASS_WITH_WARNINGS | 0 | zero blockers, mandatory CI passed, all agents completed, mandatory evidence verified, only advisory items remain |
| PASS | 0 | no unresolved findings or gaps |

INCOMPLETE is never silently turned into PASS. It only becomes PASS_WITH_WARNINGS when every blocking reason is removed by trusted evidence.

## Flow

1. **Read** the PR through the pinned read-only GitHub MCP container. The workflow runs the base branch code, never the PR's.
2. **Verify CI** for the exact head SHA. A SHA mismatch or incomplete diff becomes an integrity error and INCOMPLETE, with no model call.
3. **Collect context** (`collector.ts`) from the trusted base commit: base version of changed files, route registrations, app config, imported dependencies, related tests, architecture and coding standards, acceptance criteria. Budgets: `context.*` in `policy.yaml`.
4. **Review** with six agents. Responses are validated; invalid or empty ones are retried twice (1s, 2s backoff).
5. **Classify gaps** (`gaps.ts`). Duplicates are merged by token similarity.
   - MANDATORY: names an acceptance criterion with no test, or matches a mandatory evidence item whose verifier fails.
   - ADVISORY: everything else a reviewer misses, including a gap about an AC that is covered.
   - INFORMATIONAL and TECHNICAL: matched by the regexes in `gapClasses`.
6. **Evidence loop** (`factory.ts`): retrieve evidence for open gaps, re-run only the agents that asked, at most 2 rounds, stop when nothing new is found. Evidence is kept per revision.
7. **Decide** with the pure `evaluate()` function in `gate.ts`, then write `report.json` and `report.md`.

Mandatory evidence verifiers (deterministic, no AI): `ci-checks`, `coverage`, `revision`, `acceptance-tests`.

## Configuration

Everything lives in `tools/ai-pr-review-factory/policy.yaml`, loaded from the base checkout so a PR cannot weaken it. Sections: `gate`, `acceptanceCriteria`, `mandatoryEvidence`, `gapClasses`, `context`, `evidence`, `reliability`, `humanApproval`. Hard limits are enforced on load: `maxIterations` and `retries` at most 2, `aiMayApprove` and `aiMayMerge` false. Another factory can pass its own file with `--policy` or call `review(input, {provider, policy, reader})`.

## Call budget

Six reviews plus two evidence rounds could want 18 calls, so `maxCalls` is 14. The order of claims is fixed:
1. Each of the six mandatory reviews has a reserved first call. A retry may use a call only if every agent that has not run yet still keeps its own.
2. Evidence re-runs get what is left (14 minus the six reviews and their retries). When the limit is hit mid-round, the remaining re-runs are skipped and a TECHNICAL gap names the cut, so the report is never silent.
3. If the budget ends before a mandatory review runs, that agent is reported as "did not run" and the status is INCOMPLETE. Skipped evidence never produces PASS: unresolved mandatory gaps still block, and a skipped round adds a visible gap.

## Acceptance criterion proof

A test that merely exists is not proof. A criterion is VERIFIED only when all of these hold:
- an enabled test (not `skip`, `todo`, `xit`, `t.skip()` or `{skip: true}`, also not inside a skipped `describe`) names the criterion id as a whole token (AC-10 never proves AC-1) on a line this PR added;
- that same test block contains an assertion (comments and string contents do not count);
- the required `tests` CI check passed and the CI evidence (from the trusted GitHub CI reader: positive check ids, revision equal to the head SHA) belongs to the exact head SHA, with no stale or mismatched revision. Bare check states supplied by a caller are never enough while `gate.requireCiEvidence` is true (the default);
- the criterion id appears on a test line added by this PR; the test itself is then checked in the head file read from the head SHA when available, otherwise in the PR's added lines. An older test in the base branch never proves a new criterion.

The verifier scans text. It cannot prove the assertion is meaningful; the reviewer agents and the human still judge that.

## Repository context

- Policy, workflow code and the review runtime come from the trusted base commit.
- The base commit is read with `git ls-tree`/`cat-file` by SHA, regular blobs only.
- Head files are fetched as inert git objects and read as text with `--head <sha>` (only when it equals the reviewed revision). They are labelled "UNTRUSTED head commit version" in the prompt and used for context and test-proof scanning. They never change policy, and no head code is checked out, installed or executed in this workflow. A test pins that.

## Failure handling

| Failure | Behaviour |
|---|---|
| Timeout | not retried (billing unknown); agent FAILED; INCOMPLETE |
| Invalid JSON, empty response, truncated output | retried twice (1s, 2s); then FAILED; INCOMPLETE |
| Rate limit 429, outage 5xx | retried twice; then FAILED; INCOMPLETE |
| 401, 402, 403 (bad key, no credits) | not retried; all further requests stop; INCOMPLETE |
| Token or cost budget exhausted | remaining work skipped and reported; INCOMPLETE if a mandatory review is missing |
| Missing mandatory evidence | MANDATORY gap; INCOMPLETE |
| Stale SHA, incomplete diff | INCOMPLETE without any model call |
| Missing or pending CI | INCOMPLETE; failed required CI is FAIL with no model call |
| Duplicate gaps | merged into one gap, retrieved once |

## Human approval profiles

`humanApproval.profile` in `policy.yaml` selects the posture. **PRODUCTION is the default.**

| | PRODUCTION | DEMO |
|---|---|---|
| Independent approvals | 1 | 0 |
| Code owner and last-push approval | required | not required |
| Stale approval dismissal | yes | yes |
| Quality gate check (`PDLC live AI review`) | required | required |
| Merge | manual only | manual only |
| AI approve or merge | never | never |

Validation refuses a policy that weakens PRODUCTION, drops the quality gate check, or enables AI approval or merge. DEMO lowers the approval count to 0. With no approval required, the code-owner and last-push approval requirements that depend on an approval are not applied either; stale approval dismissal and the quality gate check stay on.

`node install/generate-ruleset.mjs --write [--profile demo]` writes `config/human-review.ruleset.json` (PRODUCTION) or `config/human-review.demo.ruleset.json`. Tests fail on drift. `check-approvals.mjs <owner/repo> 0` verifies a DEMO repository. The workflow has read-only permissions and no approve or merge command. Applying a ruleset to GitHub is a manual admin step.

## Report

`report.md` shows the decision reasons, resolved gaps (with the evidence that resolved them), unresolved mandatory gaps, advisory gaps, evidence sources (path, sha256, round), per-agent attempts and retries, tokens and cost.

## Tests

`npm test` in the factory covers all four statuses, the bypass attempts, deduplication, the loop, retries, the collector and policy parsing. `tests/fixtures/regression-gaps.json` holds the real gap lists of PR #5 and PR #8. Both end PASS_WITH_WARNINGS when the mandatory evidence is verified. The same PR #8 gaps block (INCOMPLETE) when an acceptance criterion has no test, and a flaked reviewer still gives INCOMPLETE.
