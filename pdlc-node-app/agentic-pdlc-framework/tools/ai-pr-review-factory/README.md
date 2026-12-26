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

Agents are independent calls with read-only context and task-specific Markdown instructions. The shared skill defines the evidence and output contract. They run sequentially by design, so observed usage can be checked before another request; a parallel executor would need budget reservations and reconciliation. No agent has tools, shell execution, Git credentials, or write access. TypeScript validation and policy are enforced outside the model. The harness does not publish reviews or merge PRs.

## Live review token usage

Run `npm run plan -- input.json` in the factory directory for an offline size comparison. No provider, API key or paid requests are needed. The output lists each agent’s planned context bytes and summarized paths. The baseline uses the same revision, required CI states and requirements with the whole compact diff. Counts exclude system instructions, schemas and retries. Check the live usage report for actual tokens and costs.

With `routeContext: true`, security gets all changed files. Other reviewers get changed-line counts for npm lockfiles, including version, integrity, install-script and nonstandard source lines. These counts describe changed text, not validation of package contents. Architecture and performance summarize test files. Performance also summarizes README and changelog edits. Application code, manifests, workflows, deletions and unknown formats remain visible. If a responsible reviewer is disabled, the corresponding files remain visible to everyone. Set `routeContext: false` to restore full context. Mock providers keep the original input. The full input limit still applies before routing.

A failed mandatory check stops live calls and fails the gate. Unknown checks still prevent PASS. The CI adapter supplies check states for the head revision. Local inputs are caller assertions. No model may override these states. All configured reviewers remain mandatory. Checkpoint reuse requires an exact fingerprint match including the routed context.

The optional `agentOutputTokens` map (for example `{"code":8000,"testing":12000}`) limits each named reviewer per request, including citation retries. The lower of the configured cap, provider limit and remaining share applies. Start with measured output distributions because truncation prevents PASS.

Each agent receives its own numbered diff. The harness removes repeated Git headers and labels added lines with a numeric reference. The model returns that reference and an exact source excerpt. The harness resolves the path and line locally and checks the excerpt against the original diff. An exact copy of the annotated line is accepted only after matching its reference and source. The validator never searches other lines for a replacement. A failed citation leaves the review incomplete unless corrected. Verified findings, including blockers, remain in the report. Rejection diagnostics identify the finding number and available numeric references without saving the rejected quote.

Live requests use a strict JSON schema and request low reasoning effort. Use a model that supports structured outputs. Reasoning controls depend on model support. The report includes provider-reported reasoning tokens within the output count. If a breakdown is unavailable the aggregate reasoning and non-reasoning counts are null. The harness never stores reasoning text.

Optionally set `OPENROUTER_REVIEW_MAX_TOKENS` in the factory's local `.env` or GitHub Actions repository variables. This positive integer budgets output across one review. Each remaining agent gets an equal share of the unused budget, rounded down and capped at `OPENROUTER_MAX_TOKENS`. For example, a 24,000-token budget and six reviewers allow the first reviewer up to 4,000 tokens if the per-request limit permits it. Leaving the variable unset preserves the per-call limit alone. Provider-reported usage can exceed a requested cap. Exhaustion, truncation or a missing result prevents PASS.

## Configure the factory

Edit factory.config.json (or pass --config your-policy.json):
- agents: select a subset of the six agent roles.
- maxInputBytes: limit serialized user input, not exact tokens.
- Set the per-call output limit in OPENROUTER_MAX_TOKENS. Live reviews require a positive integer even with --config. Mock reviews need no environment settings.
- maxCalls: total provider calls per run, persisted before calls.
- maxObservedCostUsd: stop before a new call when accumulated known cost reaches this threshold. A single request may exceed it; unknown usage stops future calls. This is NOT an absolute spending cap. Use an OpenRouter key with a provider-side limit as additional protection.
- OPENROUTER_TIMEOUT_MS is required for live reviews. Set it in the environment in milliseconds per request (1 to 2147483647).
- requiredChecks: names of trusted CI results that must be PASS.

OpenRouter response usage is recorded from provider-reported input/output tokens and charged cost, never from estimates by the model. Missing usage is treated as unknown. A timeout or interrupted call with unknown billing stops the run. Check provider activity before starting a new run.

### Testing citation correction

The default six-call policy reserves every call for a mandatory review. To permit one extra testing citation correction, set `maxCalls` to 7 in a custom policy. The factory considers this only after all primary reviews, with known usage and enough remaining input, output and request budget, below the observed cost threshold. The retry must return every rejected finding in order with the same rule, message and severity and valid evidence. It cannot remove a prior blocker or gap. Reports record correction usage separately and include it in totals. Rejected model content is kept in memory only, so resuming a checkpoint never replays a missed or interrupted correction.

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
Implement the Provider interface in src/types.ts to support other model services. GitHub, GitLab, Bitbucket or Jira adapters can create the same ReviewInput without changing core review logic. CLI exit status: 0 PASS, 1 FAIL, 2 INCOMPLETE or execution error. A host can parse report.json rather than terminal output.

## Quality gate

- FAIL: an accepted BLOCKER finding or a failed required CI check.
- INCOMPLETE: missing/failed agent, missing usage, unverified requirements or other reported gaps, missing mandatory CI evidence, mock mode, or cost threshold reached.
- PASS: all configured agents complete, no blocker, no unresolved gaps, required checks PASS. This is only a recommendation within the provided scope, not formal proof. A human must assess findings, severity, and readiness.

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

### Evidence in live GitHub reviews

The CI adapter records GitHub Actions check IDs for the exact head SHA. For coverage it requires a successful tests check, the same Node CI workflow as the trusted checkout and a recognized coverage command from the head manifest. A pass establishes the configured thresholds for the reported source scope (90% lines, 85% branches, 90% functions). It does not provide measured percentages or per-change coverage. Changes to the workflow or an unrecognized command require independent verification and leave the review incomplete. Local JSON inputs are caller assertions.

The adapter may send up to 12,000 bytes of imported base source to the review provider. Only regular Git blobs under the app and factory source roots are eligible. The selection ignores changed files and stops at the input limit. Reviewers can use these references for context only. Citations must still match added diff lines.

Optional recommendations appear under advisories. Missing required proof stays in gaps and blocks PASS. CI, coverage, failed reviewers, budgets and citation validation are enforced separately from model recommendations.
