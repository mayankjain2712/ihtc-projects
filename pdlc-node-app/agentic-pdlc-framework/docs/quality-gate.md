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

## Human approval

`node install/generate-ruleset.mjs --write` regenerates `install/config/human-review.ruleset.json` from `humanApproval` in the policy (required approvals, code owners, last-push approval, required check `PDLC live AI review`, no bypass). A test fails if the committed file drifts. The workflow has read-only permissions and contains no approve or merge command. Applying the ruleset to GitHub is a manual step for a repository admin.

## Report

`report.md` shows the decision reasons, resolved gaps (with the evidence that resolved them), unresolved mandatory gaps, advisory gaps, evidence sources (path, sha256, round), per-agent attempts and retries, tokens and cost.

## Tests

`npm test` in the factory covers all four statuses, the bypass attempts, deduplication, the loop, retries, the collector and policy parsing. `tests/fixtures/regression-gaps.json` holds the real gap lists of PR #5 and PR #8. Both end PASS_WITH_WARNINGS when the mandatory evidence is verified. The same PR #8 gaps block (INCOMPLETE) when an acceptance criterion has no test, and a flaked reviewer still gives INCOMPLETE.
