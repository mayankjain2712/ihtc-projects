import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { parseYaml } from "../src/yaml-lite.ts";
import { DEFAULT_POLICY, loadPolicy, resolvePolicy } from "../src/policy.ts";

test("yaml-lite parses nested maps, lists, inline collections, quotes and comments", () => {
  const v = parseYaml("a:\n  b: [1, 'x, y', {k: v}]  # note\n  c:\n    - name: n\n      on: true\n    - plain\nd: \"q: r\"\n");
  assert.deepEqual(v, { a: { b: [1, "x, y", { k: "v" }], c: [{ name: "n", on: true }, "plain"] }, d: "q: r" });
});

test("yaml-lite rejects unsafe or unsupported constructs", () => {
  for (const bad of ["a:\n\tb: 1", "a: &x 1", "a: !tag 1", "a: |\n  text", "a: 1\na: 2", "__proto__: 1", "constructor: {a: 1}"])
    assert.throws(() => parseYaml(bad), undefined, bad);
});

test("policy.yaml is the single source of truth and equals the built-in defaults", async () => {
  const file = await loadPolicy(fileURLToPath(new URL("../policy.yaml", import.meta.url)));
  assert.deepEqual(file, DEFAULT_POLICY);
});

test("a policy can never allow AI to approve or merge, or exceed hard limits", () => {
  assert.throws(() => resolvePolicy({ humanApproval: { aiMayApprove: true } }), /AI approval/);
  assert.throws(() => resolvePolicy({ humanApproval: { aiMayMerge: true } }), /AI approval/);
  assert.throws(() => resolvePolicy({ evidence: { maxIterations: 3 } }), /maxIterations/);
  assert.throws(() => resolvePolicy({ reliability: { retries: 3 } }), /retries/);
  assert.throws(() => resolvePolicy({ context: { initialMaxBytes: 10_000_000 } }), /initial/i);
});

test("overrides merge deeply and leave other defaults intact", () => {
  const p = resolvePolicy({ gate: { coverage: { statements: 95 } } });
  assert.equal(p.gate.coverage.statements, 95);
  assert.equal(p.gate.coverage.branches, DEFAULT_POLICY.gate.coverage.branches);
});

test("policy validation is type-strict: blanks, truthy strings and inherited names cannot weaken it", () => {
  assert.throws(() => resolvePolicy({ gate: { coverage: { lines: null } } }), /coverage/);
  assert.throws(() => resolvePolicy({ acceptanceCriteria: { requireTestEvidence: null } }), /booleans/);
  assert.throws(() => resolvePolicy({ gate: { requireCiEvidence: "yes" } }), /requireCiEvidence/);
  assert.throws(() => resolvePolicy({ evidence: { maxCostUsd: null } }), /maxCostUsd/);
  assert.throws(() => resolvePolicy({ humanApproval: { profiles: { PRODUCTION: { requireCodeOwners: "yes" } } } }), /PRODUCTION|profiles/);
  assert.throws(() => resolvePolicy({ humanApproval: { profile: "constructor" } }), /unknown profile/);
  assert.throws(() => resolvePolicy(JSON.parse('{"__proto__": {"polluted": true}}')), /forbidden key/);
  assert.throws(() => resolvePolicy({ mandatoryEvidence: [{ id: "x", verifier: "ci-checks", description: "d", match: "x" }] }), /must include/);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
