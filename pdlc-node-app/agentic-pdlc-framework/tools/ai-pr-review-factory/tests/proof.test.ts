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
