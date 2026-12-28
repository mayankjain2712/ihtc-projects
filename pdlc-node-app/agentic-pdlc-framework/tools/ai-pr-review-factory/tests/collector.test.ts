import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectContext, gitReader, memoryReader, newLedger, changedFiles } from "../src/collector.ts";
import { resolvePolicy } from "../src/policy.ts";
import { diff, files, input } from "./helpers.ts";

test("collects base version, routes, config, imports, related tests and standards read-only", () => {
  const ledger = newLedger("abc123");
  collectContext(input, resolvePolicy({}), memoryReader(files), ledger);
  const kinds = Object.fromEntries(ledger.items.map(i => [i.path, i.kind]));
  assert.equal(kinds["src/task-routes.js"], "base-version");
  assert.equal(kinds["src/app.js"], "route-registration");
  assert.equal(kinds["package.json"], "app-config");
  assert.equal(kinds["src/tasks.js"], "imported-dependency");
  assert.equal(kinds["tests/task-routes.test.js"], "related-test");
  assert.equal(kinds["config/project.yaml"], "standards");
  assert.ok(ledger.items.every(i => /^[a-f0-9]{64}$/.test(i.sha256)));
});

test("acceptance criteria come from the PR description", () => {
  const ledger = newLedger("r");
  collectContext({ ...input, requirements: "- IHTC-6-AC-1: fields param\nnoise" }, resolvePolicy({}), memoryReader(files), ledger);
  assert.equal(ledger.items.find(i => i.kind === "acceptance-criteria")?.text, "- IHTC-6-AC-1: fields param");
});

test("file and byte budgets and per-file truncation are enforced", () => {
  const big = memoryReader({ ...files, "src/tasks.js": "x".repeat(50_000) });
  const ledger = newLedger("r");
  collectContext(input, resolvePolicy({ context: { initialMaxFiles: 2, initialMaxBytes: 7000, maxBytesPerFile: 3000 } }), big, ledger);
  assert.ok(ledger.items.length <= 2);
  assert.ok(ledger.items.reduce((n, i) => n + i.bytes, 0) <= 7000 + 50);
  assert.ok(ledger.items.every(i => i.bytes <= 3100));
});

test("a changed file is parsed from the diff, new files have no base version", () => {
  const d = diff + "diff --git a/src/new.js b/src/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.js\n@@ -0,0 +1 @@\n+a\n";
  const c = changedFiles(d);
  assert.deepEqual(c.map(f => [f.path, f.isNew]), [["src/task-routes.js", false], ["src/new.js", true]]);
});

test("gitReader reads blobs of one commit, never symlinks or traversal", () => {
  const repo = mkdtempSync(join(tmpdir(), "gr-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  git("init", "-q"); git("config", "user.email", "t@example.test"); git("config", "user.name", "t");
  mkdirSync(join(repo, "src")); mkdirSync(join(repo, "tests"));
  writeFileSync(join(repo, "src/a.js"), "export const a = 1\n");
  writeFileSync(join(repo, "tests/a.test.js"), "import '../src/a.js'\n");
  writeFileSync(join(repo, "secret.txt"), "outside");
  symlinkSync("../secret.txt", join(repo, "src/link.js"));
  git("add", "-A"); git("commit", "-qm", "base");
  const sha = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "src/a.js"), "changed after base\n");
  const r = gitReader(repo, sha);
  assert.equal(r.read("src/a.js"), "export const a = 1\n", "reads the commit, not the working tree");
  assert.equal(r.read("src/link.js"), null);
  assert.ok(!r.list().includes("src/link.js"));
  assert.equal(r.read("../secret.txt"), null);
  assert.equal(r.read("/etc/passwd"), null);
  assert.deepEqual(r.grep("a.js", ["tests"]), ["tests/a.test.js"]);
  assert.throws(() => gitReader(repo, "main"), /full commit SHA/);
});

test("gitReader ignores replacement refs, so the SHA always names the real tree", () => {
  const repo = mkdtempSync(join(tmpdir(), "gr-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  git("init", "-q"); git("config", "user.email", "t@example.test"); git("config", "user.name", "t");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/a.js"), "real\n"); git("add", "-A"); git("commit", "-qm", "base");
  const sha = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "src/a.js"), "forged\n"); git("add", "-A"); git("commit", "-qm", "forged");
  git("replace", sha, git("rev-parse", "HEAD"));
  assert.equal(git("cat-file", "blob", sha + ":src/a.js"), "forged", "the replacement ref is active for plain git");
  assert.equal(gitReader(repo, sha).read("src/a.js"), "real\n");
});
