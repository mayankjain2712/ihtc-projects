import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Workflow safety and head-fetch reporting checks (moved out of premerge.test.ts so each PR is self-contained).
test("context: the workflow never checks out, installs or runs head code and runs only base code", async () => {
  const wf = await readFile(new URL("../../../install/.github/workflows/ai-pr-review.yml", import.meta.url), "utf8");
  assert.doesNotMatch(wf, /npm (ci|install|test|run)|npx|yarn|pnpm|node [^\n]*(head|pull)/i);
  assert.match(wf, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(wf, /fetch --no-tags --depth=1 --no-write-fetch-head origin/);
  assert.doesNotMatch(wf, /git (checkout|merge|switch|pull|worktree)/);
  assert.match(wf, /uses: actions\/checkout@v4\n {8}with:\n {10}ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/, "head checkout exists only for the mock bootstrap step");
  assert.match(wf, /name: Bootstrap first PR with mock review only\n {8}if: steps\.runtime\.outputs\.trusted != 'true'/);
});

test("the workflow records the head fetch outcome, warns on failure and shows it in the summary", async () => {
  const wf = await readFile(new URL("../../../install/.github/workflows/ai-pr-review.yml", import.meta.url), "utf8");
  assert.match(wf, /echo "status=failed" >> "\$GITHUB_OUTPUT"/);
  assert.match(wf, /echo "status=fetched" >> "\$GITHUB_OUTPUT"/);
  assert.match(wf, /::warning::Head commit objects could not be fetched/);
  assert.match(wf, /--head-status "\$\{HEAD_STATUS:-not-attempted\}"/);
  assert.match(wf, /Head fetch: \$\{report\.evidence\?\.headFetch\?\.status/);
  assert.doesNotMatch(wf, /fetch [^\n]*\|\| true/, "a failed fetch is never swallowed");
});
