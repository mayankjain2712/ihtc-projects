import test from "node:test";
import assert from "node:assert/strict";
import { proveCriterion } from "../src/proof.ts";

const AC1 = "X-1-AC-1";
const file = (text: string) => [{ file: "tests/a.test.js", text }];
const good = (id: string) => `test('${id} works', () => {\n  assert.ok(true)\n})\n`;

test("a test naming AC-10 never proves AC-1 (whole-token match)", () => {
  assert.equal(proveCriterion(file(good("X-1-AC-10")), AC1).verified, false);
  assert.equal(proveCriterion(file(good("B-X-1-AC-1")), AC1).verified, false);
  assert.equal(proveCriterion(file(good("X-1-AC-1")), AC1).verified, true);
  assert.equal(proveCriterion(file(good("X-1-AC-1:")), AC1).verified, true);
});

test("tests inside block or line comments are not proof", () => {
  assert.equal(proveCriterion(file("/*\n" + good(AC1) + "*/\n"), AC1).verified, false);
  assert.equal(proveCriterion(file("// " + good(AC1).split("\n").join("\n// ")), AC1).verified, false);
  assert.equal(proveCriterion(file(`test('other', () => {\n  // ${AC1}\n  assert.ok(1)\n})\n`), AC1).verified, false);
  assert.equal(proveCriterion(file("/* note */\n" + good(AC1)), AC1).verified, true);
});

test("the id and the assertion must be in the same enabled test block, on an added line", () => {
  const text = `test('${AC1} placeholder', () => {\n  run()\n})\n\ntest('older', () => {\n  // ${AC1}\n  assert.ok(true) // ${AC1}\n})\n`;
  assert.equal(proveCriterion(file(text), AC1).verified, false, "id only in an assertion-free test or comment");
  const both = `test('${AC1} works', () => {\n  assert.ok(true)\n})\n`;
  assert.equal(proveCriterion(file(both), AC1, [{ file: "tests/a.test.js", text: `test('${AC1} works', () => {` }]).verified, true);
  assert.equal(proveCriterion(file(both), AC1, [{ file: "tests/a.test.js", text: "  something unrelated" }]).verified, false, "the id line was not added by this PR");
  const split = `test('${AC1} works', () => {\n  run()\n})\n\ntest('other', () => {\n  assert.ok(true)\n})\n`;
  assert.equal(proveCriterion(file(split), AC1, [{ file: "tests/a.test.js", text: `test('${AC1} works', () => {` }]).verified, false, "a different test asserts");
});

test("assertion-shaped strings, runtime skips and continuation-line skip options do not count", () => {
  assert.equal(proveCriterion(file(`test('${AC1} should (work)', () => {\n  run('assert.ok(1)')\n})\n`), AC1).verified, false);
  assert.equal(proveCriterion(file(`test('${AC1}', (t) => {\n  t.skip()\n  assert.ok(true)\n})\n`), AC1).verified, false);
  assert.equal(proveCriterion(file(`test('${AC1}', {\n  skip: true\n}, () => {\n  assert.ok(true)\n})\n`), AC1).verified, false);
  assert.equal(proveCriterion(file(`test('${AC1}', { skip: false }, () => {\n  assert.ok(true)\n})\n`), AC1).verified, true);
});

test("an added line in another file cannot certify an identical unchanged line", () => {
  const text = `test('${AC1} works', () => {\n  assert.ok(true)\n})\n`;
  const elsewhere = [{ file: "tests/other.test.js", text: `test('${AC1} works', () => {` }];
  assert.equal(proveCriterion(file(text), AC1, elsewhere).verified, false);
  assert.equal(proveCriterion(file(text), AC1, [{ file: "tests/a.test.js", text: elsewhere[0].text }]).verified, true);
});

test("skip options after the fourth header line and childless describe blocks do not count", () => {
  const long = `test('${AC1}', {\n  timeout: 1,\n  concurrency: 1,\n  retries: 0,\n  todo: false,\n  skip: true }, () => {\n  assert.ok(x)\n})\n`;
  assert.equal(proveCriterion(file(long), AC1).verified, false, "skip on the sixth header line");
  assert.equal(proveCriterion(file(long.replace("skip: true", "skip: false")), AC1).verified, true);
  assert.equal(proveCriterion(file(`describe('${AC1}', () => {\n  assert.ok(x)\n})\n`), AC1).verified, false, "childless describe");
  assert.equal(proveCriterion(file(`describe('${AC1}', () => {\n  it('works', () => {\n    assert.ok(x)\n  })\n})\n`), AC1).verified, true, "describe with a test child");
});

test("a callback-like word in a title or option value does not hide later skip options", () => {
  const t = (title: string) => `test('${title} ${AC1}', {\n  name: 'a => b',\n  skip: true }, () => {\n  assert.ok(x)\n})\n`;
  assert.equal(proveCriterion(file(t("handles function calls")), AC1).verified, false);
  assert.equal(proveCriterion(file(t("maps a => b")), AC1).verified, false);
  assert.equal(proveCriterion(file(t("plain").replace("skip: true", "skip: false")), AC1).verified, true);
});

test("header options are read by a lexer: functions, quoted keys, computed keys, spreads and variables", () => {
  const t = (opts: string) => file(`test('${AC1}', ${opts}, () => {\n  assert.ok(x)\n})\n`);
  const proven = (opts: string) => proveCriterion(t(opts), AC1).verified;
  // the two outstanding defects
  assert.equal(proven("{ onX: () => 1, skip: true }"), false, "function expression before skip");
  assert.equal(proven("{ onX: function () { return 1 }, todo: true }"), false, "function keyword before todo");
  assert.equal(proven("{ 'skip': true }"), false, "single-quoted key");
  assert.equal(proven('{ "todo": "later" }'), false, "double-quoted key with a reason");
  assert.equal(proven("{ ['skip']: true }"), false, "computed string key");
  // ambiguity is never proof
  assert.equal(proven("{ ...shared }"), false, "spread");
  assert.equal(proven("{ [flag]: true }"), false, "computed key");
  assert.equal(proven("{ skip: process.env.CI }"), false, "dynamic value");
  assert.equal(proven("{ skip }"), false, "shorthand");
  assert.equal(proven("opts"), false, "options passed by variable");
  // clear, enabled headers still prove
  assert.equal(proven("{ onX: () => 1, skip: false }"), true);
  assert.equal(proven("{ 'skip': false, timeout: 5 }"), true);
  assert.equal(proven("{ name: 'skip: true', note: \"todo: x\" }"), true, "skip text inside strings is not an option");
  assert.equal(proven("{ timeout: `a${1}b` }"), true);
  assert.equal(proven("5000"), true, "a numeric timeout");
  assert.equal(proveCriterion(file(`test('${AC1}', async (t) => {\n  assert.ok(x)\n})\n`), AC1).verified, true);
  assert.equal(proveCriterion(file(`test('${AC1}', function () {\n  assert.ok(x)\n})\n`), AC1).verified, true);
  assert.equal(proveCriterion(file(`it.skip('${AC1}', () => {\n  assert.ok(x)\n})\n`), AC1).verified, false);
  assert.equal(proveCriterion(file(`test('${AC1}', { skip: true,\n`), AC1).verified, false, "unterminated header");
});

test("escaped, numeric or unreadable option entries are ambiguous and never prove a criterion", () => {
  const proven = (opts: string) => proveCriterion(file(`test('${AC1}', ${opts}, () => {\n  assert.ok(x)\n})\n`), AC1).verified;
  assert.equal(proven("{ 'sk\\u0069p': true }"), false, "unicode-escaped key");
  assert.equal(proven('{ "sk\\x69p": true }'), false, "hex-escaped key");
  assert.equal(proven("{ 1: 2, skip: true }"), false, "numeric key");
  assert.equal(proven("{ ?? }"), false, "unreadable entry");
  assert.equal(proven("{ /* flaky */ skip: true }"), false, "a comment never hides the option");
  assert.equal(proven("{ concurrency: 2, timeout: 100 }"), true, "plain options are fine");
});
