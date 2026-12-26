import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenRouterProvider } from "../src/provider.ts";
import { defaultConfig } from "../src/factory.ts";

test("OpenRouter requires a valid environment limit and sends it as max_tokens", async t => {
  const budget = process.env.OPENROUTER_REVIEW_MAX_TOKENS;
  delete process.env.OPENROUTER_REVIEW_MAX_TOKENS;
  t.after(() => {
    if (budget === undefined) delete process.env.OPENROUTER_REVIEW_MAX_TOKENS;
    else process.env.OPENROUTER_REVIEW_MAX_TOKENS = budget;
  });
  const timeout = process.env.OPENROUTER_TIMEOUT_MS;
  t.after(() => {
    if (timeout === undefined) delete process.env.OPENROUTER_TIMEOUT_MS;
    else process.env.OPENROUTER_TIMEOUT_MS = timeout;
  });
  const original = process.env.OPENROUTER_MAX_TOKENS;
  t.after(() => {
    if (original === undefined) delete process.env.OPENROUTER_MAX_TOKENS;
    else process.env.OPENROUTER_MAX_TOKENS = original;
  });
  delete process.env.OPENROUTER_MAX_TOKENS;
  const create = () => new OpenRouterProvider("test", "test");
  assert.throws(create, /OPENROUTER_MAX_TOKENS/);
  for (const invalid of ["", "0", "-1", "3.5", "12x", "9007199254740992"]) {
    process.env.OPENROUTER_MAX_TOKENS = invalid;
    assert.throws(create, /OPENROUTER_MAX_TOKENS/);
  }
  const config = await defaultConfig();
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    assert.equal(JSON.parse(String(options.body)).max_tokens, 4321);
    return Response.json({});
  });
  process.env.OPENROUTER_MAX_TOKENS = "4321";
  delete process.env.OPENROUTER_TIMEOUT_MS;
  assert.throws(create, /OPENROUTER_TIMEOUT_MS/);
  for (const invalid of ["", "0", "-1", "1.2", "10ms", "2147483648"]) {
    process.env.OPENROUTER_TIMEOUT_MS = invalid;
    assert.throws(create, /OPENROUTER_TIMEOUT_MS/);
  }
  process.env.OPENROUTER_TIMEOUT_MS = "123456";
  const timer = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  await create().review({agent:"code", system:"", context:"", config});
  assert.deepEqual(timer.mock.calls[0].arguments, [123456]);
});
