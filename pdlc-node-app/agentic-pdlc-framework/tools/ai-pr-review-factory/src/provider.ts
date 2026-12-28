import type { Provider, ProviderResponse, Usage } from "./types.ts";
import { addedLines } from "./diff.ts";
import { ProviderRejected } from "./reliability.ts";

function positiveInteger(name: string, maximum = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name]?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw) || Number(raw) > maximum) {
    throw Error(`Set ${name} to a positive integer up to ${maximum}`);
  }
  return Number(raw);
}

function readUsage(data: any): Usage | null {
  if (!data || !Number.isSafeInteger(data.prompt_tokens) || data.prompt_tokens < 0 ||
      !Number.isSafeInteger(data.completion_tokens) || data.completion_tokens < 0 ||
      !Number.isFinite(data.cost) || data.cost < 0) return null;
  const usage: Usage = {inputTokens:data.prompt_tokens, outputTokens:data.completion_tokens, costUsd:data.cost};
  const reasoning = data.completion_tokens_details?.reasoning_tokens;
  if (Number.isSafeInteger(reasoning) && reasoning >= 0 && reasoning <= usage.outputTokens) {
    usage.reasoningTokens = reasoning;
  }
  return usage;
}

const text = {type:"string"};
const findingFields = {
  ref: {type:"integer"}, severity: {type:"string", enum:["BLOCKER","WARNING","SUGGESTION"]},
  ruleId:text, evidence:text, message:text, recommendation:text
};
const responseFormat = {
  type:"json_schema", json_schema:{name:"review", strict:true, schema:{
    type:"object", additionalProperties:false, required:["findings","gaps","advisories"],
    properties:{
      findings:{type:"array", items:{type:"object", additionalProperties:false,
        required:Object.keys(findingFields), properties:findingFields}},
      gaps:{type:"array", items:text}, advisories:{type:"array", items:text}
    }
  }}
};

export class OpenRouterProvider implements Provider {
  readonly compact = true;
  readonly reviewMaxTokens?: number;
  id = "openrouter";
  model: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  private key: string;
  constructor(key = process.env.OPENROUTER_API_KEY, model = process.env.OPENROUTER_MODEL) {
    if (!key?.trim() || !model?.trim()) throw Error("Set OPENROUTER_API_KEY and OPENROUTER_MODEL in .env");
    this.maxOutputTokens = positiveInteger("OPENROUTER_MAX_TOKENS");
    this.timeoutMs = positiveInteger("OPENROUTER_TIMEOUT_MS", 2 ** 31 - 1);
    if (process.env.OPENROUTER_REVIEW_MAX_TOKENS) {
      this.reviewMaxTokens = positiveInteger("OPENROUTER_REVIEW_MAX_TOKENS");
    }
    this.key = key; this.model = model;
  }
  async review({system,context,outputLimit}: Parameters<Provider["review"]>[0]): Promise<ProviderResponse> {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method:"POST",
      headers:{Authorization:"Bearer "+this.key,"Content-Type":"application/json","X-Title":"AI PR Review Factory"},
      body:JSON.stringify({
        model:this.model, messages:[{role:"system",content:system},{role:"user",content:context}],
        max_tokens:Math.min(this.maxOutputTokens,outputLimit ?? this.maxOutputTokens),
        reasoning:{effort:"low"}, response_format:responseFormat, stream:false
      }),
      signal:AbortSignal.timeout(this.timeoutMs)
    });
    if (!response.ok) throw new ProviderRejected("OpenRouter HTTP "+response.status+" (check key, credits, model availability or rate limits)",response.status);
    const data = await response.json();
    if (data.error) throw new ProviderRejected("OpenRouter returned an error");
    const usage = readUsage(data.usage);
    return {text: data.choices?.[0]?.message?.content ?? "",model:data.model ?? this.model,usage,finishReason:data.choices?.[0]?.finish_reason ?? "unknown"};
  }
}

// Deterministic demonstration provider; never pretends to be an LLM or comprehensive scanner.
export class MockProvider implements Provider {
  id="mock"; model="fixture-rules";
  async review({agent,context}: Parameters<Provider["review"]>[0]): Promise<ProviderResponse> {
    const input = JSON.parse(context);
    const findings = addedLines(input.diff).flatMap(l=>{
      const match = agent==="security" && /db\.query\(.*\+\s*req\.query/.test(l.text) ? ["SQL_INJECTION","BLOCKER","SQL query concatenates request input","Use a parameterized query."] :
        agent==="code" && /JSON\.parse\(req\.query/.test(l.text) ? ["UNSAFE_PARSE","WARNING","Unchecked JSON parsing can throw","Validate input and handle parsing errors."] : null;
      return match ? [{severity:match[1],ruleId:match[0],file:l.file,line:l.line,evidence:l.text.trim(),message:match[2],recommendation:match[3]}] : [];
    });
    return {text:JSON.stringify({findings,gaps:agent==="requirements"&&!input.requirements?["Requirements not provided"]:[]}), model:this.model,usage:{inputTokens:0,outputTokens:0,costUsd:0},finishReason:"stop"};
  }
}
