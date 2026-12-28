import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent, Provider, ReviewInput } from "../src/types.ts";
import { memoryReader, type RepoReader } from "../src/collector.ts";

export const dir = () => mkdtemp(join(tmpdir(), "qg-"));
export const noSleep = async () => {};
export const CHECKS = { tests: "PASS", lint: "PASS", sast: "PASS" } as const;
export const LINE = "export const route = 2";
export const diff = "diff --git a/src/task-routes.js b/src/task-routes.js\n--- a/src/task-routes.js\n+++ b/src/task-routes.js\n@@ -1 +1,2 @@\n import { x } from './tasks.js'\n+" + LINE + "\n";
/** CI evidence as the trusted GitHub CI reader produces it, bound to one revision. */
export const ciFor = (revision: string) => ({ revision, base: "b", ids: { tests: 11, lint: 12, sast: 13 }, coverage: { include: "src/**", exclude: null, lines: 95, branches: 90, functions: 95 } });
export const input: ReviewInput = { id: "PR-9", revision: "abc123", diff, checks: CHECKS, ci: ciFor("abc123"), requirements: "Plain requirements" };
export const files = {
  "src/task-routes.js": "import { x } from './tasks.js'\n",
  "src/tasks.js": "export const x = 1\n",
  "src/app.js": "app.set('query parser', parse)\nregisterTaskRoutes(app)\n",
  "package.json": '{"scripts":{"test":"node --test"}}',
  ".github/workflows/ci.yml": "name: ci\n",
  "tests/task-routes.test.js": "test('route', () => {})\n",
  "config/project.yaml": "codingStandards:\n  maxFunctionLines: 10\n"
};
export const reader = (): RepoReader => memoryReader(files);

type Call = { agent: Agent; context: string; n: number };
export type Plan = (call: Call) => { gaps?: string[]; warning?: boolean; raw?: string; throws?: Error; finish?: string };
/** A compact-mode provider whose answer for every call is scripted. */
export function scripted(plan: Plan = () => ({})) {
  const calls: Call[] = [];
  const counts: Partial<Record<Agent, number>> = {};
  const provider: Provider = {
    id: "fixture", model: "fixture", compact: true,
    async review({ agent, context }) {
      const call = { agent, context, n: (counts[agent] = (counts[agent] ?? 0) + 1) };
      calls.push(call);
      const step = plan(call);
      if (step.throws) throw step.throws;
      const findings = step.warning ? [{ ref: 1, severity: "WARNING", ruleId: "STYLE", evidence: LINE, message: "Style", recommendation: "Fix" }] : [];
      const text = step.raw ?? JSON.stringify({ findings, gaps: step.gaps ?? [], advisories: [] });
      return { text, model: "fixture", usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 }, finishReason: step.finish ?? "stop" };
    }
  };
  return { provider, calls };
}
