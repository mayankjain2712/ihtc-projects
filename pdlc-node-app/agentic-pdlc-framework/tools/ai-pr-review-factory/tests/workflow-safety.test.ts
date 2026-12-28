import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { dir } from "./helpers.ts";
import { cp, mkdir, writeFile, readFile } from "node:fs/promises";

// Workflow safety and head-fetch reporting checks (moved out of premerge.test.ts so each PR is self-contained).
test("context: the workflow never checks out, installs or runs head code and runs only base code", async () => {
  const wf = await readFile(new URL("../../../install/.github/workflows/ai-pr-review.yml", import.meta.url), "utf8");
  assert.doesNotMatch(wf, /npm (ci|install|test|run)|npx|yarn|pnpm|node [^\n]*(head|pull)/i);
  assert.match(wf, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(wf, /fetch --no-tags --depth=1 --no-write-fetch-head origin/);
  assert.doesNotMatch(wf, /git (checkout|merge|switch|pull|worktree)/);
  assert.equal(wf.match(/uses: actions\/checkout@/g)?.length, 1);
  assert.doesNotMatch(wf, /ref: .*pull_request\.head|persist-credentials: true/);
  assert.match(wf, /persist-credentials: false/);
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

const workflow = await readFile(new URL("../../../install/.github/workflows/ai-pr-review.yml", import.meta.url), "utf8");
const agents = ["code","security","architecture","testing","requirements","performance"].map(agent => ({agent,status:"COMPLETE"}));
const mandatory = ["ci-checks","coverage","revision","acceptance-tests"].map(verifier => ({verifier,state:"VERIFIED"}));
const gate = {status:"PASS", blockers:0, warnings:0, gaps:[], mandatory, unresolvedMandatory:[]};
const ci = {revision:"head",base:"base"};

// Execute the actual workflow decision with isolated reports, without a model or credentials.
async function verdict(change = {}, env = {}) {
  const cwd = await dir();
  const report = {provider:"openrouter", revision:"head", ci, agents, gate, ...change};
  await mkdir(join(cwd,"runs/review"), {recursive:true});
  await writeFile(join(cwd,"runs/review/report.json"), JSON.stringify(report));
  const input = workflow.slice(workflow.indexOf("import { appendFileSync }")).split("\n          JS")[0];
  const run = spawnSync(process.execPath, ["--input-type=module"], {cwd, input, env:{
    LIVE:"true", EXPECTED_HEAD:"head", BASE_SHA:"base", CLI_EXIT:"0", GITHUB_STEP_SUMMARY:join(cwd,"summary"), ...env
  }});
  assert.equal(run.stderr.toString(), "");
  return run.status;
}

test("workflow preserves the four gate exit codes", async () => {
  for (const [status, code] of Object.entries({PASS:0,PASS_WITH_WARNINGS:0,FAIL:1,INCOMPLETE:2}))
    assert.equal(await verdict({gate:{...gate,status}}, {CLI_EXIT:String(code)}), code);
});

test("legacy reports cannot satisfy the gate", async () => {
  assert.equal(await verdict({gate:{...gate,mandatory:undefined}}), 2);
  assert.equal(await verdict({gate:{...gate,mandatory:mandatory.slice(1)}}), 2);
  assert.equal(await verdict({gate:{...gate,mandatory:[...mandatory,{state:"PENDING"}]}}), 2);
});

test("mock, failed CLI, incomplete specialists and stale revisions cannot pass", async () => {
  for (const change of [{provider:"mock"},{revision:"old"},{ci:{...ci,base:"old"}},{agents:[]},{agents:agents.slice(1)}])
    assert.equal(await verdict(change), 2);
  assert.equal(await verdict({}, {LIVE:"false"}), 2);
  assert.equal(await verdict({}, {CLI_EXIT:"2"}), 2);
});

test("the trusted gate is mandatory before any credentialed PR read", async () => {
  const cwd = await dir();
  const tool = "agentic-pdlc-framework/tools/ai-pr-review-factory";
  await cp(new URL("../src", import.meta.url), join(cwd,tool,"src"), {recursive:true});
  const input = workflow.split("run: |\n")[1].split("\n      - name:")[0]
    .replace(/^ {10}/gm,"").replaceAll("__APP_DIR__","");
  const run = () => spawnSync("bash", ["-e"], {cwd, input, env:{PATH:process.env.PATH, GITHUB_OUTPUT:join(cwd,"output")}}).status;
  assert.equal(run(), 2, "missing policy");
  for (const policy of ["version: 2","gate: {}","version: 1\ngate: {requireCiEvidence: false}","version: 1\ngate: {requiredChecks: [lint]}"]) {
    await writeFile(join(cwd,tool,"policy.yaml"),policy);
    assert.notEqual(run(), 0, policy);
  }
  await cp(new URL("../policy.yaml", import.meta.url), join(cwd,tool,"policy.yaml"));
  assert.equal(run(), 0);
  await writeFile(join(cwd,tool,"src/gate.ts"),"");
  assert.equal(run(), 2, "missing gate");
});

test("only live mode adds repository context to the revision-bound request", () => {
  const script = workflow.slice(workflow.indexOf("mode=mock"), workflow.indexOf("[[ ! -e runs/review"));
  function args(LIVE:string) {
    const input = script + 'echo "$mode" "${extra[@]}"';
    return spawnSync("bash", ["-e"], {input, encoding:"utf8", env:{
      LIVE, EXPECTED_HEAD:"head", GITHUB_WORKSPACE:"repo", BASE_SHA:"base", HEAD_FETCHED:"true", HEAD_STATUS:"fetched"
    }}).stdout.trim();
  }
  assert.equal(args("false"), "mock --policy policy.yaml --expected-revision head");
  assert.equal(args("true"), "live --policy policy.yaml --expected-revision head --repo repo --base base --head head --head-status fetched");
});
