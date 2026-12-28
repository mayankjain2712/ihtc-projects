# AI PR Review & Quality Gate Factory

A runnable, dependency-free Node.js/TypeScript assessment prototype. Run locally without API credits in mock mode, or call OpenRouter with your choice of model in live mode.

## Quick start (Mac/Linux)

Requires **Node.js 22.18+** (Node 24 recommended). No external npm dependencies or build step; Node runs the erasable TypeScript directly.

```bash
cd ai-pr-review-factory
node -v
npm test
npm run demo
npm run eval
```

The risky demo intentionally exits 1 (FAIL): one blocker and one warning. The mock clean case is INCOMPLETE, not an AI approval. Reports are under `runs/<uuid>/report.md`, `report.json`, and `checkpoint.json`. Mock token and cost values are zero because no model is called.

## Test with OpenRouter

1. Create an API key at https://openrouter.ai/settings/keys. Prefer a dedicated key with a small provider-side credit limit.
2. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
3. Edit .env locally, using a currently available model ID from https://openrouter.ai/models:
   ```dotenv
   OPENROUTER_API_KEY=your-key-here
   OPENROUTER_MODEL=your-selected-model-id
   OPENROUTER_MAX_TOKENS=8192
   OPENROUTER_TIMEOUT_MS=180000
   ```
   Free models may be rate limited and may fail to return valid structured JSON. No specific free model is assumed to remain available.
4. Run:
   ```bash
   npm run review -- --input examples/risky-pr.json --live --out runs/live-1
   ```
   Use a new output directory for another run, or omit --out to generate one. For a project with a completed checkpoint, use --resume as documented below.
5. Inspect `runs/live-1/report.md` and `report.json`. If your model returns invalid JSON, incomplete output, or ungrounded evidence the associated agent is marked FAILED, rather than silently accepted.

Live mode sends the annotated diff, requirements, response schema and agent instructions to OpenRouter and its routing providers. Never use confidential client data, patient data, or production secrets without approval. Start with the synthetic fixtures. No API key is embedded here. Do not paste keys into chat.

OpenRouter API documentation: https://openrouter.ai/docs/api-reference/chat-completion
Usage documentation: https://openrouter.ai/docs/cookbook/administration/usage-accounting

## Run against your own Git repository

From the factory directory, generate a review input using two local commits:
```bash
node src/git-input.ts --repo /path/to/your/repo --base main --head HEAD --out my-pr.json
# Inspect my-pr.json; remove confidential content or use a sanitized repo.
npm run review -- --input my-pr.json --mock
npm run review -- --input my-pr.json --live
```
Use master instead of main when appropriate. The adapter computes merge-base-to-head diff without shell interpolation or external diff commands. Optional `--requirements acceptance-criteria.txt` adds requirements. It does not fetch branches or modify repositories. Add trusted CI results to the `checks` map only after they actually run; do not mark checks PASS just to get a passing gate. The default checks are tests, lint and SAST.

Input is intentionally a transport-neutral contract:
```json
{
  "id": "PR-101",
  "revision": "commit-sha",
  "diff": "diff --git ...",
  "requirements": "Text from a Jira ticket or other requirements source",
  "checks": {"tests":"UNKNOWN","lint":"UNKNOWN","sast":"UNKNOWN"}
}
```

Supported scope: standard unified textual diffs and findings on added source lines. Large diffs are rejected rather than silently shortened. Binary-only, deletion-only and quoted-path edge cases are not supported. Full repository context and test execution are not supplied to the LLM. Add trusted upstream artifacts via your adapter or expand the contract before a production rollout.

## Architecture

```text
Local Git / external CI / external SDLC factory
                  |
        ReviewInput (JSON)
                  |
        Validation + bounded context
                  |
     Agent harness (orchestrator)
       |   checkpoint before/after each call
       |   per-call timeout + output cap
       |   observed cost + request limit
       |
       +-- Code agent
       +-- Security agent
       +-- Architecture agent
       +-- Testing agent
       +-- Requirements agent
       +-- Performance agent
                  |
     Evidence validation (exact added line)
                  |
   Deterministic quality gate + CI check results
                  |
     Markdown + JSON + human review
```

Reviewers run sequentially with read-only context. The factory enforces policies locally and cannot approve or merge.

## Live review token usage

Run `npm run plan -- input.json` offline to compare planned context bytes with full context. Counts exclude instructions, schemas and retries. With `routeContext` enabled, security keeps every file. Other agents summarize lockfiles. Architecture and performance summarize tests, and performance summarizes README and changelog edits. Without a responsible reviewer, files stay visible. Only added lines in each reviewer’s own diff are valid citations. Set `routeContext` to false for full diffs.

Failed mandatory checks stop live calls. Unknown checks prevent PASS. Optional `agentOutputTokens` caps also apply to retries, within provider and shared budgets. The default observed cost threshold is $0.50. A request can overshoot it.

Live requests use a strict JSON schema and request low reasoning effort. Use a model that supports structured outputs. Reasoning controls depend on model support. The report includes provider-reported reasoning tokens within the output count. If a breakdown is unavailable the aggregate reasoning and non-reasoning counts are null. The harness never stores reasoning text.

Optionally set `OPENROUTER_REVIEW_MAX_TOKENS` in the factory's local `.env` or GitHub Actions repository variables. This positive integer budgets output across one review. Each remaining agent gets an equal share of the unused budget, rounded down and capped at `OPENROUTER_MAX_TOKENS`. For example, a 24,000-token budget and six reviewers allow the first reviewer up to 4,000 tokens if the per-request limit permits it. Leaving the variable unset preserves the per-call limit alone. Provider-reported usage can exceed a requested cap. Exhaustion, truncation or a missing result prevents PASS.

## Configure the factory

Edit factory.config.json (or pass --config your-policy.json):
- agents: select a subset of the six agent roles.
- maxInputBytes: limit serialized user input, not exact tokens.
- Set the per-call output limit in OPENROUTER_MAX_TOKENS. Live reviews require a positive integer even with --config. Mock reviews need no environment settings.
- maxCalls: total provider calls per run, persisted before calls (14: six reviews, two retries each, plus evidence re-runs).
- maxObservedCostUsd: stop before a new call when accumulated known cost reaches this threshold. A single request may exceed it; unknown usage stops future calls. This is NOT an absolute spending cap. Use an OpenRouter key with a provider-side limit as additional protection.
- OPENROUTER_TIMEOUT_MS is required for live reviews. Set it in the environment in milliseconds per request (1 to 2147483647).
- requiredChecks: names of trusted CI results that must be PASS.

OpenRouter response usage is recorded from provider-reported input/output tokens and charged cost, never from estimates by the model. Missing usage is treated as unknown. A timeout or interrupted call with unknown billing stops the run. Check provider activity before starting a new run.

### Testing citation correction

The six mandatory reviews reserve one call each for a mandatory review. To permit one extra testing citation correction, set `maxCalls` to 7 in a custom policy. The factory considers this only after all primary reviews, with known usage and enough remaining input, output and request budget, below the observed cost threshold. The retry must return every rejected finding in order with the same rule, message and severity and valid evidence. It cannot remove a prior blocker or gap. Reports record correction usage separately and include it in totals. Rejected model content is kept in memory only, so resuming a checkpoint never replays a missed or interrupted correction.

## Pluggable integration

A host factory can call the API directly (using a Node version that supports TS imports):
```ts
import { review } from "./ai-pr-review-factory/src/factory.ts";
import { OpenRouterProvider } from "./ai-pr-review-factory/src/provider.ts";

const result = await review({
  id: "PR-42",
  revision: commitSha,
  diff: unifiedDiff,
  requirements: jiraAcceptanceCriteria,
  checks: trustedCiResult
}, { provider: new OpenRouterProvider() });

if (result.gate.status !== "PASS") {
  // Hold the downstream workflow for review.
}
```
Implement the Provider interface in src/types.ts to support other model services. GitHub, GitLab, Bitbucket or Jira adapters can create the same ReviewInput without changing core review logic. CLI exit status: 0 PASS or PASS_WITH_WARNINGS, 1 FAIL, 2 INCOMPLETE or execution error. A host can parse report.json rather than terminal output.

## Quality gate

Precedence: FAIL > INCOMPLETE > PASS_WITH_WARNINGS > PASS. Full design, policy keys and reporting are in [docs/quality-gate.md](../../docs/quality-gate.md).

| Status | Exit | When |
|---|---|---|
| FAIL | 1 | confirmed BLOCKER, critical security violation, or a failed mandatory CI check |
| INCOMPLETE | 2 | required agent failed after retries, mandatory evidence missing or unverified, CI pending or unavailable, incomplete diff or SHA mismatch, mock or stale review |
| PASS_WITH_WARNINGS | 0 | no blockers, mandatory CI passed, every agent completed, mandatory evidence verified, only advisory findings or gaps remain |
| PASS | 0 | nothing unresolved |

Reviewer "gaps" are classified by trusted policy, not by the model: MANDATORY (blocks), ADVISORY, INFORMATIONAL and TECHNICAL. Only acceptance criteria and the mandatory evidence listed in `policy.yaml` can block. A model cannot downgrade a mandatory item or invent a blocking one. INCOMPLETE is never converted to PASS: a gap only stops blocking when deterministic evidence resolves it.

New components (all in `src/`, no npm dependencies):
- `policy.yaml` / `policy.ts` / `yaml-lite.ts`: externalised policy, loaded from the trusted base checkout. A PR cannot weaken its own gate. `aiMayApprove` and `aiMayMerge` can never be true.
- `collector.ts`: read-only context from the trusted base commit (base version of changed files, route registrations, app config, imported dependencies, related tests, standards, acceptance criteria) within byte and file budgets.
- `gaps.ts` / `gate.ts`: deduplication, classification, mandatory-evidence verifiers and the pure `evaluate()` decision.
- `reliability.ts`: bounded retries with exponential backoff.

Evidence resolution loop: after the first review, each open gap triggers targeted retrieval. Only the agents that asked are re-run, at most 2 extra rounds, stopping early when no new evidence exists. Findings from earlier passes are kept, and a failed re-run never replaces a completed review. The ledger (path, sha256, round, who has seen it) is stored in the checkpoint and reused for the same revision via `--evidence-cache`.

Reliability: empty, truncated or invalid responses and HTTP rejections are retried twice with 1s/2s backoff. Timeouts and unknown billing are not retried (fail closed). One call per not-yet-run agent stays reserved, so retries cannot starve later reviews. `maxCalls` is 14. See docs/quality-gate.md for the call budget, acceptance criterion proof and approval profiles.

CLI additions: `--policy <yaml>`, `--repo <dir> --base <sha>` (read-only base context), `--head <sha>` (untrusted head files as read-only data), `--expected-revision <sha>`, `--evidence-cache <json>`. A review report includes `evidence` (sources, rounds), `humanApproval`, per-agent `attempts`, and token and cost totals.

Exact evidence validation verifies a line exists, not that the model's interpretation is correct. Existing CI results are received from the caller and are not independently authenticated here. In production, connect only a trusted CI integration tied to the exact commit and enforce the gate externally.

## Checkpoint and resume

```bash
npm run review -- --input examples/risky-pr.json --live --out runs/live-1 --resume
```

Completed agents are not rerun. Input, model, provider, policy and prompts must match the fingerprint. A run directory lock prevents concurrency. If a process was forcibly killed, verify it has stopped before removing its stale run.lock. If a call was in-flight, it is marked failed with unknown cost; the harness intentionally stops subsequent billable requests. Resume preserves evidence rather than claiming a successful recovery. Checkpoint files contain potentially sensitive source evidence; keep them private.

## Evaluation

```bash
npm test
npm run eval
# Explicit paid/live evaluation; may perform up to 12 model requests:
npm run eval -- --live
```

Two synthetic cases, expected defect locations and a clean negative case report precision/recall. This is a very small regression smoke set using agent+line matching, not a general quality benchmark. Expand to independently labelled cases before making quality claims or choosing a model.

See docs/assessment.md for the demonstration plan and measurement template.

### GitHub evidence

The adapter checks the head SHA, job IDs, successful tests, unchanged CI workflow and recognized coverage command. Thresholds apply to the reported scope only. Local inputs are caller assertions. Mandatory gaps block PASS. Optional advisories remain visible.

Up to 12 KB of trusted base references may accompany the diff within the input limit. These include imported source blobs and selected review workflow, provider and validator excerpts. They cannot serve as head evidence or citations.
