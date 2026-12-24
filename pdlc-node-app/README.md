# PDLC Node app

A Node.js 24 JSON API with no runtime dependencies. Use this directory as
the Git and IDE root. The PDLC framework is bundled locally.

## Local development

```sh
npm ci
npm run verify
npm start
```

Open http://127.0.0.1:3000/ or request `GET /health` for `{"status":"ok"}`.
Use `npm run dev` for automatic reload. HOST and PORT override the defaults.
The test suite uses a temporary loopback port. Coverage measures src/app.js.

## PDLC

[Project settings](config/project.yaml) define the stack, commands and approval
policy. [Integration settings](config/integrations.yaml) leave remote services
disabled. No API key is needed to run the app, tests or mock review.

- In Claude Code, start with `/scan`, `/test` or `/review`.
- Use `npm run review:eval` to exercise two synthetic PRs. Expected verdicts
  are FAIL and INCOMPLETE. Mock mode cannot authorize a merge.
- Once a branch has commits, use `/ai-pr-review main HEAD` against the local base.
- Use [the approval guide](agentic-pdlc-framework/skills/human-approval.md)
  for human review, release approval and administrator setup.

## GitHub activation

Publish the initial baseline on main before opening feature PRs. Configure the
actual repository owner and name in both config files and enable sourceControl.github.
Push CI runs tests, lint and sast on each branch head. PR jobs separately
test the merge result. The review workflow uses the Actions token for GitHub MCP.
See [live review configuration](agentic-pdlc-framework/mcp/github-mcp.md#automatic-pr-review)
for the OpenRouter secret and variables. Live mode sends code and PR text to
external providers. Enable it only for authorized repositories.

The AI check stays red in mock mode. Enable required checks only after the live
integration works. Configure human CODEOWNERS, the ruleset and environment
reviewers in GitHub. The production job is disabled until a deployment script
exists, the environment is protected, and PDLC_PRODUCTION_ENABLED is true.
