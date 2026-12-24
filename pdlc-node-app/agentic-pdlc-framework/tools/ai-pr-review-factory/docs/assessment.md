# Assessment demonstration

## Evidence aligned to the nine themes

| Theme | Prototype evidence | Further work |
|---|---|---|
| Client restrictions | Synthetic repo-independent input fixtures | Get permission before real data |
| Productivity | Baseline template below | Collect measured results from fresh tasks |
| Usage & cost | Provider-reported per-agent usage, duration, persisted calls, unknown usage stops | Central dashboard and telemetry alerting |
| Quality | 8 automated harness tests and 2 synthetic evaluation fixtures | Independently labelled larger regression set and trusted CI |
| Guardrails | Read-only model interface, bounds, validated outputs, gate outside LLM | External IAM, provider-side budget and verified CI adapter |
| Building blocks | Agent Markdown, shared skill, provider, harness, validation | Demonstrate how each executes |
| Context/state | Bounded diff and fingerprinted checkpoints | Repository retrieval, multi-worker persistence |
| Design choices | Sequential budget-aware orchestration, provider interface, no MCP dependency | Compare models and framework alternatives with real data |
| Reuse | JSON API, TS function, CLI, configuration, local Git adapter | Publish versioned package and onboard another maintainer |

## Demo sequence
1. Run npm test and npm run demo; show actual findings with file/line evidence.
2. Run npm run review -- --input examples/clean-pr.json --mock. Show INCOMPLETE rather than false approval.
3. Run live mode using an available model and inspect per-agent usage and costs.
4. Show a request-limit configuration (set maxCalls to 1 in a copy of the config) and run it against a clean fixture; demonstrate an incomplete gate.
5. Resume a completed run; compare persisted request count. Explain the fail-closed interrupted-call case.
6. Run npm run eval. Explain the sample size and limitations.
7. Generate input from a local synthetic Git repository, then reuse review() from a separate workflow.

## Measured productivity: record observations, not invented savings

Use fresh comparable PRs of similar change size/complexity and rotate manual vs AI-assisted review. Include human verification, rework and setup time. Record missed defects against independently reviewed ground truth.

| PR | Changed lines | Manual minutes | AI elapsed minutes | Human verification minutes | Rework minutes | Cost USD | Confirmed findings | Missed defects |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| | | | | | | | | |

Time saved = (manual time - AI-assisted total time) / manual time * 100.
Define elapsed and engineer-active time separately; do not double count concurrent activities. Track unique adopting engineers and change outcomes over time.

Compare at least two available OpenRouter models on the same held-out labelled dataset; compare precision, recall, latency, malformed output rate, total cost and reviewer effort. Select based on evidence, not preference.
