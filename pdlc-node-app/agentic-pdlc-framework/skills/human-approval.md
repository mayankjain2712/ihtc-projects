# Human approval policy

Read config/project.yaml at each handoff. PR and production approval are mandatory
even for hotfixes and autonomous runs. Never approve, merge, enable auto-merge,
bypass protections, or dispatch a production release as an agent.

## Requirements

When humanInLoop.requirements.approvalRequired is true, pause before design or
implementation. Show the acceptance criteria and requirements revision (use
git hash-object on the requirements file). Require an explicit product owner or
BA approval of that revision in the ticket. Record the decision link, actor,
time and revision in the handoff. Invalidate approval when requirements change.
Missing configuration defaults to false for this step only.

## Pull request

1. Read the actual PR head, CI and reviews with GitHub MCP or gh. On FAIL
   return findings to the developer. On INCOMPLETE ask the tech lead to resolve
   evidence gaps. Neither permits merging. Rerun for the new revision.
2. On live PASS request independent human code owners using GitHub. Hand off
   the report URL, revision and remaining warnings. Report AWAITING HUMAN REVIEW.
3. Require at least one independent human approval (or the higher configured
   minimum), resolved threads and GitHub's required reviews on the current head.
   Exclude the author, automation accounts and stale or dismissed reviews.
   Changes requested return to implementation. Recheck after each push.
4. Only a human merges. Use PR review links and the Actions run as audit evidence.
   If protections cannot be verified report UNVERIFIED and stop the release.

## Production

A separate release manager must approve the exact release in the production
environment. A PR approval never authorizes production. A human starts a fresh
release from the protected default branch. Record run URL, commit, reviewer
and decision. Stop on rejection, missing evidence or changed revision.

## Repository administrator setup

After the bootstrap PR, configure live review and verify the three CI jobs.
Protect the initial installation with existing human review. The bootstrap
mock run cannot satisfy the live gate. Activate the new required check only
once the trusted runtime is on the default branch.

- Add a catch-all entry such as `* @your-org/human-reviewers` in
  `.github/CODEOWNERS` using real human owners with write access. Add explicit
  owners for workflows, review code and deployment scripts. Verify every
  override. Keep bots and service accounts outside reviewer groups.
- Under Settings → Rules → Rulesets import
  `agentic-pdlc-framework/install/config/human-review.ruleset.json`.
  Increase the count to match minimumHumanApprovals. Protect other release
  branches separately. Disable auto-merge and Actions PR approval in Settings.
- Configure the production environment with release managers as required
  reviewers, prevent self-review, disable administrator bypass and restrict
  deployments to the protected default branch. Use environment-scoped secrets.
  Use the bundled production workflow only after providing an executable
  `scripts/deploy-production` for your project. For existing pipelines put the
  environment and approval verification on the job that actually deploys.
  Remove any direct deploy-on-merge or tag path that bypasses this gate.
- Verify with `node agentic-pdlc-framework/install/check-approvals.mjs OWNER/REPO 1`
  using authenticated gh. Missing permissions or unsupported protections are
  unresolved. This checks settings, not human identity or alternate deploy paths.
