# AI PR review and quality gate: completion record

This file is the persistent checklist and evidence record for the AI PR Review & Quality Gate Factory. Update it as work completes. Execution modes: **local** (automated tests, fake or mock provider, no network), **live** (real GitHub Actions run with OpenRouter). Nothing below is called live unless a real run produced it.

## 1. Completion checklist

| # | Item | Status |
|---|---|---|
| 1 | Original combined PR #9 kept as backup (`backup/pr9-quality-gate`, tag `backup/pr9-a2fb264`) | done |
| 2 | Split into five PRs, each under 100,000 serialized bytes | done (sizes in section 2) |
| 3 | PR #10 installer and CODEOWNERS fixes: reviewed, findings triaged | done, awaiting human review and merge |
| 4 | PR #11 quality gate core: blockers triaged, genuine defects fixed | done, awaiting human review and merge |
| 5 | Defect fixes propagated to dependent branches (3, 4, 5) | done (branches rebuilt, local checks green) |
| 6 | PR 3 context collector opened | **blocked: needs #11 merged** |
| 7 | PR 4 wiring opened | **blocked: needs PR 3 merged** |
| 8 | PR 5 workflow, ruleset, docs opened | **blocked: needs #10 and PR 4 merged** |
| 9 | Live end-to-end run of the new gate on a small PR | **blocked: needs PR 5 merged** |
| 10 | Fresh review of PR #8 with the new gate | **blocked: needs PR 5 merged** |
| 11 | Ruleset applied and verified | **blocked: needs your explicit authorization** (commands in section 8) |
| 12 | Equivalence to PR #9 confirmed on the merged base | **blocked: needs all merges** |
| 13 | PR #9 closed | **not authorized yet** |

## 2. PR map and input size

Serialized input is `JSON.stringify` of the review input (diff, PR body, CI metadata), measured against the 120,000-byte limit with a 100,000-byte target.

| Order | Branch | PR | Contents | Input size | Depends on |
|---|---|---|---|---|---|
| 0 | `split/1-pr5-install-fixes` | #10 | install template sync, app-dir validation, CODEOWNERS | 25,008 B | none |
| 1 | `split/2-quality-gate-core` | #11 | policy, gaps, proof, gate, retries | about 80 KB | none |
| 2 | `split/3-context-collector` | pending | read-only context collector, test helpers | about 20 KB | #11 merged |
| 3 | `split/4-wire-quality-gate` | pending | runtime wiring, CLI flags, evidence loop, failure tests | about 92 KB (keep the PR body short) | PR 2 merged |
| 4 | `split/5-workflow-ruleset-docs` | pending | workflow, rulesets, approval profiles, docs | about 70 KB | #10 and PR 3 merged |

Merge order: #10 and #11 in any order, then PR 2, PR 3, PR 4.

## 3. PR #10 triage (installer fixes)

Live review of the old gate: INCOMPLETE, 0 blockers, 8 warnings, 3 gaps. INCOMPLETE is the old gate treating any gap as a failure, which the new gate replaces.

| Finding | Classification | Justification |
|---|---|---|
| Ambiguity checked before the preserved-workflow exit | Documented design | The installer fails closed when two app folders exist, because the runtime file list needs one app dir. |
| Installer writes through symlinked `.github` or `.github/workflows` | False positive | `ai-pr-review.mjs` rejects a symlinked `.github`, `.github/workflows` and the workflow file before any write (tests: "symlinked tool folders are not candidates", per-segment symlink test). |
| App-folder regex duplicated in installer and `evidence.mjs` | Advisory | Deliberate: the installer is standalone. A contract test keeps both identical. |
| `evidence.mjs` reads `PDLC_APP_DIR` by default | Advisory | Fail-closed when unset or invalid; tested for unset and empty. |
| Duplicated layout path, brittle source and substring tests | Advisory | Style findings, no behavioural risk. |
| Missing tests (limit fallback script, nested symlink segment, sub-folder CI checks, no-workflow assertion on the unsafe-folder case) | Advisory test gaps | Behaviour is covered by the other cases. Not changed, to avoid another paid review for a test-only edit. |
| Gaps asking for ruleset and approval proof | Documented | Human approval is outside this PR. Section 8. |

No confirmed defects, so PR #10 is unchanged.

## 4. PR #11 triage (quality gate core)

Four live reviews ran: run 1 (8 blockers), run 2 (13), run 3 (14), run 4 (16, head `dd23e73`; one agent hit the cost threshold). Findings repeat across agents, so they are deduplicated below. Line numbers are from the reviewed heads. Run 4 contained one new genuine item (added-line location), fixed below. Run 5 (16 blockers, head `13b71e3`, all six agents but one failed on the cost threshold) re-reported only the documented limitations below plus finer variants of line identity (same text at another line of the same file) and indentation-based block boundaries, which need an AST parser and line-exact diff mapping (future enhancement, not done). Review iteration on this PR stops here by decision: each run costs about 0.5 USD and only re-reports these items.

### Genuine defects (fixed)

| Finding (agents) | File:line | Root cause | Evidence | Resolution | Regression test |
|---|---|---|---|---|---|
| `AC-10` proves `AC-1` (code, security) | proof.ts:32 | substring `includes` | run 1 | whole-token match | proof.test "whole-token match" |
| Commented-out test counts (code, requirements) | proof.ts:27 | blocks parsed before comments were removed | run 1 | comments blanked first | proof.test "block or line comments" |
| Unchanged head test satisfies "added line" policy (code, requirements, architecture) | gaps.ts:93 | head files replaced the diff as proof source | run 2 | id must be on an added line inside the same enabled test | quality-gate "unchanged head test" |
| An added line in one file certifies an identical unchanged line in another (code, testing, requirements) | proof.ts:45, gaps.ts:135 | added lines compared by text only | run 4 | added lines are matched by file and text | proof.test "added line in another file" |
| Id and assertion can come from different blocks (code, architecture, testing) | gaps.ts:122 | two independent checks | run 3 | one block check: id line is added, test enabled, assertion in the same block | proof.test "same enabled test block" |
| Assertion text inside strings, `t.skip()`, continuation-line skip, `{skip:false}` misread (security, requirements) | proof.ts:7,32,36 | regex scan on raw text | runs 1 to 3 | strings stripped before assertion check, runtime skip, header window, lookahead fix | proof.test "assertion-shaped strings" |
| Bare check states reach PASS, ids 0 or negative accepted, coverage not required without CI (all agents) | gaps.ts:64,73,87 | caller-supplied states trusted | runs 1 to 3 | `gate.requireCiEvidence` (default true): trusted CI reader evidence with positive ids, bound revision, and coverage is required | quality-gate "CI evidence must come from the trusted CI reader" |
| Revision integrity verified with no head binding (all agents) | gaps.ts:83,87 | no expected head and no CI | runs 1 to 3 | PENDING unless CI evidence or `expectedRevision` binds the head | same test |
| Gap naming a proven then an unproven criterion is advisory (code, security, requirements) | gaps.ts:157 | first named criterion decided the class | runs 1 and 3 | any unproven criterion keeps it MANDATORY | quality-gate "proven and an unproven criterion" |
| Similar gaps about different criteria merged (code, requirements) | gaps.ts:38 | similarity ignored ids | runs 1 and 3 | gaps with different criterion ids are never merged | quality-gate "different criteria are never merged" |
| Security attribution lost by finding dedup (security, architecture) | gate.ts:11 | critical check ran after dedup | run 1 | critical check sees every agent's findings | quality-gate "security agent's finding" |
| Blank or truthy-string values pass policy validation (code, security) | policy.ts:92 to 117 | untyped checks | run 1 | strict types for numbers, booleans and profiles | policy.test "type-strict" |
| Inherited profile names (`constructor`) accepted | policy.ts:118,140 | plain property lookup | run 1 | `Object.hasOwn` | policy.test "type-strict" |
| Prototype keys in overrides | policy.ts:79 | merge did not reject them | run 1 | forbidden keys throw | policy.test "type-strict" |
| Empty `mandatoryEvidence` accepted | policy.ts:96 | no invariant | run 1 | all four verifiers required | policy.test "type-strict" |
| Percent-encoded path breaks default policy load | policy.ts:127 | `URL.pathname` | run 1 | `fileURLToPath` | covered by every default load |

### Documented limitations (not changed)

| Finding | Why it is not a defect of this change |
|---|---|
| CI states and revision are "caller supplied" with no provenance (all agents, run 4: 6 blockers) | The gate is a pure function over `ReviewInput`. The trust boundary is upstream: `ci` is produced only by `ci-checks.mjs` in the trusted base workflow from the GitHub API (check-run ids and head SHA), and the CLI refuses a live GitHub run without it. The gate now requires that evidence (positive ids, bound revision, coverage) and no longer accepts bare states. Authenticating `ReviewInput` itself would need signing, a new feature. |
| Diff-only proof can miss an enclosing skipped suite (run 4) | When head files are not fetched, proof falls back to the added lines. The workflow always fetches head files for live same-repo PRs and records the status; a failed fetch makes acceptance evidence INCOMPLETE. The fallback is only used outside that path. |
| A passing `tests` job does not prove the specific test ran (all agents, 5 blockers) | Needs per-test result attestation from CI (test reports bound to the head), which is a new feature. The gate binds the suite result to the head SHA, requires an enabled asserting test and requires the CI job id. Stated in the docs and in "Known limitations". |
| Coverage scope is not checked against policy files | Thresholds come from CI evidence for this head; scope validation is an enhancement. |
| Text scan cannot prove an assertion is meaningful | Static scan is a floor; reviewer agents and humans judge quality. |
| Retry on 5xx and missing status may re-bill | Only provider rejections before a usable response are retried, at most twice, and usage is counted. Timeouts are never retried. |
| Policy loaded relative to the running checkout | By design: the workflow runs the base checkout, so the policy is the base policy. |
| YAML parser ignores escaped quotes | `policy.yaml` uses none; the parser rejects anchors, tags and block scalars. Limitation of the dependency-free parser. |
| DEMO also relaxes code owners and last-push approval | Wording fixed: with zero required approvals those requirements do not apply. |

### Duplicates and false positives
- "Multiple rounds for one agent make order matter" (gate.ts:40): false positive. The runtime keeps one merged result per agent.
- "Stale CI test never tests staleness" (quality-gate.test:56): the test constructs a different revision; the incomplete result came from null coverage as well. Covered by the premerge stale CI test.
- Gaps asking for human approval or a job log are workflow evidence outside the gate (documented).

## 5. Quality gate decision matrix

Deterministic code decides. Agents supply findings and gaps only.

| Status | Exit | Triggers |
|---|---|---|
| FAIL | 1 | confirmed BLOCKER, critical security violation, failed mandatory CI |
| INCOMPLETE | 2 | mandatory evidence unavailable or unverified, required agent failed or did not run, CI missing or pending, stale or mismatched SHA, incomplete diff, mock review, budget exhaustion before mandatory verification |
| PASS_WITH_WARNINGS | 0 | all mandatory CI, agents and evidence verified, zero blockers, only advisory findings |
| PASS | 0 | nothing unresolved |

Precedence FAIL > INCOMPLETE > PASS_WITH_WARNINGS > PASS.

## 6. Architecture

```mermaid
flowchart TD
  A[Pull request event] --> B[Checkout trusted BASE commit]
  B --> C[Read PR through read-only GitHub MCP]
  C --> D{Integrity and CI evidence}
  D -- SHA mismatch or incomplete diff --> I[INCOMPLETE, no model call]
  D -- required CI failed --> F[FAIL, no model call]
  D -- ok --> E[Fetch head objects as inert data, record status]
  E --> G[Context collector: base context, head files as untrusted data]
  G --> H[Six agents, validate, retry twice with backoff]
  H --> J[Dedupe and classify gaps from trusted policy]
  J --> K{Open gaps with new evidence, round at most 2?}
  K -- yes --> L[Retrieve evidence, re-run only asking agents]
  L --> J
  K -- no --> M[Deterministic quality gate]
  M --> N[FAIL / INCOMPLETE / PASS_WITH_WARNINGS / PASS]
  N --> O[report.json, report.md, step summary]
  O --> P[Independent human approval via ruleset]
```

### Agent responsibilities
code (correctness), security (secrets, injection, authorization), architecture (layering, dependencies, standards), testing (assertions and coverage of the change), requirements (acceptance criteria), performance (cost of the change). Each returns structured findings and gaps; none can decide the status.

### Context collection
Selective and budgeted (`policy.yaml` `context`): base version of changed files, route registrations, app config, imported dependencies, related tests, standards, acceptance criteria, plus the head version of changed files labelled UNTRUSTED. Retrieval is read-only (`git ls-tree` and `cat-file` by SHA, regular blobs only). Initial 30 KB and 12 files, total 60 KB and 24 files, 6 KB per file. Nothing is truncated silently: truncated items are marked.

### Evidence resolution loop
After the first pass each open gap triggers targeted retrieval. Only the asking agents re-run, at most two rounds, stopping when nothing new exists, when the 14-call budget is reached, or when the evidence cost cap is hit. A cut is always reported as a gap. Prior findings are never dropped and a failed re-run never replaces a completed review.

### Configuration and guardrails
`policy.yaml` (loaded from the trusted base): gate, acceptance criteria, mandatory evidence, gap classes, context budget, evidence loop, reliability, human approval. Hard limits enforced on load: iterations and retries at most 2, AI approve and merge false, manual merge only, PRODUCTION strict. Runtime limits: 14 calls, 120,000-byte input, observed-cost threshold in `factory.config.json`. Authentication and credit errors (401, 402, 403) stop all requests. The privileged workflow never checks out, installs or runs head code.

## 7. Test scenario matrix

| # | Scenario | Expected | Actual | Evidence (test) | Mode | Result |
|---|---|---|---|---|---|---|
| 1 | Clean PR | PASS | PASS | quality-gate "PASS: everything verified" | local | pass |
| 2 | Advisory findings | PASS_WITH_WARNINGS | as expected | quality-gate "PASS_WITH_WARNINGS" | local | pass |
| 3 | Missing mandatory evidence | INCOMPLETE | as expected | premerge "missing mandatory evidence" | local | pass |
| 4 | Confirmed blocker | FAIL | as expected | quality-gate "FAIL: blockers, critical security" | local | pass |
| 5 | Failed mandatory CI | FAIL, no model call | as expected | premerge "missing CI evidence is INCOMPLETE, failed CI is FAIL" | local | pass |
| 6 | Agent timeout | INCOMPLETE, 1 call | as expected | premerge failure matrix | local | pass |
| 7 | Invalid JSON | 2 retries then INCOMPLETE | as expected | reliability, premerge matrix | local | pass |
| 8 | Empty response | 2 retries then INCOMPLETE | as expected | same | local | pass |
| 9 | Rate limit 429 | bounded retry | as expected | premerge matrix, "rate limit that clears" | local | pass |
| 10 | Insufficient credits 402 | 1 call, all requests stop | as expected | premerge "HTTP 402" | local | pass |
| 11 | Missing repository context | evidence retrieved, agent re-run | as expected | evidence-loop "gap is resolved by retrieved evidence" | local | pass |
| 12 | Head fetch failure | INCOMPLETE if mandatory evidence needs head files, else advisory | as expected | premerge "head fetch failed" (2 tests) | local | pass |
| 13 | Budget exhaustion | no false PASS | as expected | premerge "budget exhausted with mandatory evidence missing" | local | pass |
| 14 | Duplicate findings | one gap | as expected | quality-gate "repeated reviews", premerge duplicate gaps | local | pass |
| 15 | SHA mismatch | INCOMPLETE | as expected | premerge "stale SHA" | local | pass |
| 16 | Untrusted PR instructions | policy unchanged | as expected | scenarios "scenario 16" | local | pass |
| 17 | Missing acceptance criterion test | INCOMPLETE | as expected | quality-gate PR #8 regression, premerge AC proof tests | local | pass |
| 18 | Required human approval | selected profile enforced | ruleset matches profile | generate-ruleset tests | local | pass |
| 19 | Input over the limit | explicit rejection, no call | as expected | scenarios "scenario 19" | local | pass |
| 20 | Installer | every runtime file listed, present and self-contained | as expected | install runtime-files tests, installer tests | local | pass |

**Live validation status:** no scenario has run live against the new gate yet. The live runs so far (PR #10 and #11 reviews, earlier PR #5 to #9 runs) executed the old base-branch gate. Live validation of the new gate happens after PR 5 merges (section 9).

## 8. Human approval and ruleset (not applied)

Profiles are in `policy.yaml` under `humanApproval`. PRODUCTION is the default.

| | PRODUCTION | DEMO |
|---|---|---|
| Independent approvals | 1 | 0 |
| Code owner review, last-push approval | yes | not applicable with 0 approvals |
| Stale approval dismissal | yes | yes |
| Quality gate check `PDLC live AI review` | required | required |
| Merge | manual only | manual only |
| AI approve or merge | never | never |

This repository has one collaborator, so a PRODUCTION approval cannot come from someone other than the author. Choose a second reviewer, or use DEMO.

Commands to apply (run only after you authorize; replace nothing, `OWNER/REPO` is `mayankjain2712/ihtc-projects`):

```bash
# 1. repo setting: auto-merge off
gh api -X PATCH repos/OWNER/REPO -f allow_auto_merge=false
# 2. generate from policy.yaml and check for drift
node agentic-pdlc-framework/install/generate-ruleset.mjs --check                  # PRODUCTION
node agentic-pdlc-framework/install/generate-ruleset.mjs --check --profile demo   # DEMO
# 3. create the ruleset (pick one file)
gh api -X POST repos/OWNER/REPO/rulesets --input agentic-pdlc-framework/install/config/human-review.ruleset.json        # PRODUCTION
gh api -X POST repos/OWNER/REPO/rulesets --input agentic-pdlc-framework/install/config/human-review.demo.ruleset.json   # DEMO
# 4. verify (second argument is the minimum approvals: 1 for PRODUCTION, 0 for DEMO)
node agentic-pdlc-framework/install/check-approvals.mjs OWNER/REPO 1
```

`check-approvals.mjs` also checks the `production` environment reviewers; configure those first or expect that one item to report.

## 9. Live validation plan (after PR 5 merges)

1. Open a small PR (docs only). Expect PASS or PASS_WITH_WARNINGS, six agents COMPLETE, head fetch status `fetched`, artifact `ai-review-<n>-<attempt>` with `report.json` and `report.md`, step summary showing reasons and head fetch.
2. Open a small PR with an acceptance criterion and no test. Expect INCOMPLETE naming `acceptance-test-mapping`.
3. Re-run the AI review on PR #8 against the updated base and read its report. State whether it is eligible for human approval.
4. Compare token use, cost and duration in `report.json` telemetry.
5. Confirm `git diff backup/pr9-quality-gate <merged base>` shows only the documented fixes (section 10).

## 10. Intentional differences from the original PR #9

Defect fixes in section 4, the CI evidence requirement, two workflow tests moved to `workflow-safety.test.ts`, and the new scenario, proof and installer-runtime tests. Nothing was removed.

## 11. Installation and execution

```bash
node agentic-pdlc-framework/install/ai-pr-review.mjs --install      # copies the workflow and runtime files
cd agentic-pdlc-framework/tools/ai-pr-review-factory
npm test                                                             # local tests
node src/cli.ts --input pr.json --mock --out runs/demo               # mock, always INCOMPLETE
```

Live runs happen in GitHub Actions (variables `AI_PR_REVIEW_LIVE`, `OPENROUTER_*`, `PDLC_CI_JOB_NAMES`).

## 12. Known limitations

- Suite-level CI evidence: the gate cannot see which individual test ran.
- Static test scan, not an AST.
- Local runs without GitHub CI evidence can never exceed INCOMPLETE.
- Review quality depends on the model; findings vary run to run, so reviewers should read the evidence, not just the colour.
- One paid review costs about 0.5 USD at this PR size.
- A single collaborator cannot satisfy PRODUCTION approval.

## 13. Remaining manual actions

Merge #10 and #11 after human review, tell me, then I open PR 2, PR 3 and PR 4 in order. Decide the approval profile and authorize the ruleset. Close PR #9 only after the equivalence check.

## 14. Readiness assessment (current state, before merge)

| Area | State | Evidence |
|---|---|---|
| Multi-agent orchestration | Implemented, local tests, not live on new gate | six agents, targeted re-runs |
| Context engineering | Implemented | collector, budgets, routing |
| Agent harness | Implemented | validation, retries, checkpoint and resume |
| Tool integration | Implemented | GitHub MCP read-only, OpenRouter, git readers |
| Self-correction | Implemented | evidence loop, testing citation correction |
| Guardrails | Implemented | trusted base policy, caps, no head execution |
| Human-in-the-loop | Implemented, not applied | profiles, generated rulesets |
| Reliability | Implemented | failure matrix tests |
| Observability | Implemented | attempts, rounds, sources, tokens, cost in reports |
| Cost management | Implemented | 14 calls, cost threshold, evidence cap |
| Reusability | Implemented | policy file, `--policy`, provider interface |
| Evaluation and testing | Local complete, live pending | sections 7 and 9 |

## Review of PR 4: five reported blockers

Each has a reproduction in `tests/runtime-defects.test.ts`.

| # | Finding | Result | Resolution |
|---|---|---|---|
| 1 | Caller-supplied head test text accepted as evidence | Confirmed. A crafted input file could carry `headTests`. Not reachable from a PR in the workflow (`github-mcp.mjs` never emits it), but the runtime trusted it. | `review()` keeps `headTests` only when it read them from the head reader (bound to the reviewed revision). |
| 2 | Evidence cache bound to the head SHA only | Confirmed as hardening. A stale or foreign cache could feed old context to reviewers. It cannot prove acceptance criteria. | The ledger carries a key (head, base commit, policy) and a digest of its items. A cache is reused only if both match. |
| 3 | Loop starts on non-technical gaps but retrieves for technical ones | False positive. Both places filter `class !== "TECHNICAL"`. | Probe added, no code change. |
| 4 | A re-run replaces earlier gaps | Confirmed. A gap the re-run was not asked about could vanish if the model did not repeat it. | A re-run keeps every earlier gap it was not shown evidence for. |
| 5 | The final allowed call completes the review without a budget signal | False positive. Open gaps stay open, the next round reports the stop, and missing mandatory evidence is INCOMPLETE however the budget ends. | Two probes added, no code change. |

## Test header scan

The two earlier open cases are fixed: a function expression before `skip`/`todo`, and quoted or computed `skip`/`todo` keys. `src/header.ts` reads the call arguments with a small lexer (strings, templates, brackets) instead of regexes. Spreads, computed keys, dynamic values, shorthand and options passed by variable are ambiguous and count as skipped, so the criterion stays unproven (INCOMPLETE).

Remaining limitations: the scan is still static (it never runs the test), a callback that is not an inline function (`test('x', handler)`) is ambiguous and unproven, and execution proof is per CI suite, not per individual test.

## Second review of PR 4: five more defects

The rerun of the review on the wiring PR ran four of six agents (the cost threshold stopped it) and reported 12 blockers. Each was probed offline first. Tests are in `tests/runtime-defects.test.ts` and `tests/proof.test.ts`; each fails on the previous code.

| Finding | Result | Resolution |
|---|---|---|
| Escaped, numeric or unreadable option entries count as proof (`header.ts`) | Confirmed | Any entry that is not a plain readable property name counts as skipped. |
| A head reader bound to another commit is accepted (`factory.ts`) | Confirmed | `review()` requires `headReader.rev === input.revision`; otherwise an integrity error makes the gate INCOMPLETE. |
| A re-run clears a gap whose evidence never reached the prompt | Confirmed | A gap counts as answered only if a source retrieved for it is in that agent's composed prompt. Otherwise it is carried. |
| A valid BLOCKER is lost on a clean retry | Confirmed | Valid BLOCKERs from rejected attempts are kept, even when the agent ends FAILED. |
| Retry admission ignores the current agent's earlier spend | Confirmed (bounded, not fail-open) | Admission counts earlier attempts of the agent and the testing correction. |
| `{ /* flaky */ skip: true }` counts as proof | False positive. Comments are removed before the header is read. | Test added. |
| Missing head commit reported as fetched | Reporting inaccuracy only. Acceptance criteria then give INCOMPLETE. | None. |
| Cache key and digest recomputable by the cache writer | Limitation. The cache is a local file of the same job and never feeds acceptance proof. | None. |

A matrix test runs retries, partial replies and budget ends against missing CI, stale CI and a missing test. None gives PASS or PASS_WITH_WARNINGS.

Cost configuration: `maxObservedCostUsd` (0.50) lives only in `factory.config.json` of the trusted base. The workflow rewrites timeout, output tokens and the input floor from Actions variables, but has no variable for the cost threshold.

## Third review of PR 4 (all six agents ran, 12 blockers)

| Finding | Result | Resolution |
|---|---|---|
| A failed evidence re-run drops its valid BLOCKERs (5 agents) | Confirmed | The failed-rerun path keeps the re-run's valid BLOCKERs in the retained result. Test E1 fails on the old code. |
| Base reader not bound to the CI base commit | Confirmed | A base reader whose commit differs from `ci.base` gives an integrity error (INCOMPLETE). Test E2. |
| Head commit missing from the repository reported as fetched | Confirmed (reporting; the gate was already safe for acceptance criteria) | The CLI treats an unreadable head commit as a failed fetch. Test E4. |
| The in-flight marker is cleared before a retry | False positive | Only the in-memory marker is cleared. The checkpoint on disk still names the agent, so a crash fails closed. Test E3. |
| Last allowed call clears all gaps and the result is PASS | False positive | A complete review with no open gap should pass. Budget stops matter only when gaps remain (invariants test). |
| Cache key and digest come from the cache itself | Limitation | Local state of the same job. It never feeds acceptance proof. |
| Architecture and testing failed: evidence does not match the added line | Replayed (E5) | The old gate counts the rejection as a failed review. Valid BLOCKERs are kept, bounded retries run, and a required agent that never completes cannot give PASS. |

The invariants table in `tests/runtime-extra.test.ts` covers: valid blockers always FAIL, including after rejected neighbours, duplicates and budget ends; missing CI, a wrong head or base reader, partial completion and cost stops are never PASS.

## Follow-up technical debt (not part of this PR)

| Item | Detail | Impact |
|---|---|---|
| HTTP 200 error-body status handling | `provider.ts` throws `ProviderRejected` without a status for an HTTP 200 body that carries `error`. A 401/402/403 code in the body is not treated as fatal, so all 14 calls can be spent on unbilled rejections (HTTP status 401/402/403 stops after one call). | Wasted requests, bounded by the call budget. Never a PASS: every agent fails and the gate is INCOMPLETE. |
| Error-response usage accounting | Usage inside an error body is dropped because the error is assumed unbilled. | Cost under-count only if a provider bills a request and reports it in an error body. Not seen in live runs. |
| Architecture agent citation reliability | Under `openrouter/auto` the architecture agent sometimes quotes evidence that does not match the added line. The agent then counts as failed (INCOMPLETE, or FAIL if it also reported a valid blocker). | Operational noise. Seen in three live runs. Candidate fix: a correction request like the testing agent's. |

Verified offline (mocked `fetch`, no paid calls): none of these can produce PASS or PASS_WITH_WARNINGS, and normal replies preserve usage.
