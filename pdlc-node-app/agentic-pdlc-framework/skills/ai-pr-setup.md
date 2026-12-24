# Automatic GitHub PR review setup

Run from the target Git root with Node 22.18+. Skip projects without Git.
Confirm the GitHub.com origin matches the project owner and repository using
GitHub MCP get_file_contents on the target branch when available. Check
.github/workflows/ai-pr-review.yml and the review runtime there. If remote
files exist but are absent locally, reconcile the branch before installing.
Do not overwrite a custom workflow or add a duplicate under a different name.

- During setup or discovery run `node agentic-pdlc-framework/install/ai-pr-review.mjs --install`.
- Use `--check` instead for validation or before creating the ticket branch.
- Before committing run `node agentic-pdlc-framework/install/ai-pr-review.mjs --stage`.
  This also installs missing files. Review the staged diff including the new
  runtime and workflow. Resolve ignored files or missing dependencies before
  claiming installation. Never stage .env, reports or unrelated project files.

The installer reads GitHub Actions metadata with gh when available. Unknown
does not mean absent. Report missing or unverifiable settings without asking
for secret values. Never enable external transmission automatically.

After opening the PR, use GitHub MCP Actions tools or
`gh pr checks NUMBER --watch` to verify that AI PR review started for the
new head. Report missing or pending runs explicitly. If Actions is disabled,
requires approval, or no run appears, run the local mock review from
[AI PR review](ai-pr-review.md) against the actual target and head. Report
that result separately. Do not treat mock results as approval.

## Human approval

Follow `agentic-pdlc-framework/skills/human-approval.md` even in autonomous mode. After opening the PR, hand off to independent human reviewers. Report pending checks and approvals. Never approve, merge or release automatically.

During GitHub setup run `node agentic-pdlc-framework/install/check-approvals.mjs OWNER/REPO 1` using the configured repository and minimum. Report missing protections. See `agentic-pdlc-framework/skills/human-approval.md` for administrator setup.
