import type { Provider, ProviderResponse, Usage } from "./types.ts";
import { addedLines } from "./diff.ts";

export class OpenRouterProvider implements Provider {
  id = "openrouter";
  model: string;
  readonly maxOutputTokens: number;
  private key: string;
  constructor(key = process.env.OPENROUTER_API_KEY, model = process.env.OPENROUTER_MODEL) {
    if (!key?.trim() || !model?.trim()) throw Error("Set OPENROUTER_API_KEY and OPENROUTER_MODEL in .env");
    const limit = process.env.OPENROUTER_MAX_TOKENS?.trim();
    if (!limit || !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit))) {
      throw Error("Set OPENROUTER_MAX_TOKENS to a positive integer");
    }
    this.maxOutputTokens = Number(limit);
    this.key = key; this.model = model;
  }
  async review({system,context,config}: Parameters<Provider["review"]>[0]): Promise<ProviderResponse> {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method:"POST",
      headers:{Authorization:"Bearer "+this.key,"Content-Type":"application/json","X-Title":"AI PR Review Factory"},
      body:JSON.stringify({model:this.model, messages:[{role:"system",content:system},{role:"user",content:context}],max_tokens:this.maxOutputTokens,stream:false}),
      signal:AbortSignal.timeout(config.timeoutMs)
    });
    if (!response.ok) throw Error("OpenRouter HTTP "+response.status+" (check key, credits, model availability or rate limits)");
    const data = await response.json();
    if (data.error) throw Error("OpenRouter returned an error");
    const u = data.usage;
    const usage: Usage|null = u && [u.prompt_tokens,u.completion_tokens,u.cost].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)
      ? {inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,costUsd:u.cost}:null;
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
