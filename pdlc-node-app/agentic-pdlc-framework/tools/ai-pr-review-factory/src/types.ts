export type Agent = "code" | "security" | "architecture" | "testing" | "requirements" | "performance";
export type Severity = "BLOCKER" | "WARNING" | "SUGGESTION";
export type Check = "PASS" | "FAIL" | "UNKNOWN";
export type Finding = { agent: Agent; severity: Severity; ruleId: string; file: string; line: number; evidence: string; message: string; recommendation: string };
export type ReviewInput = { id: string; revision: string; diff: string; expectedRevision?: string; headStatus?: "fetched" | "failed" | "not-attempted"; headTests?: { file: string; text: string }[];
  integrityError?: string; requirements?: string; checks?: Record<string, Check>;
  ci?: {revision:string; base:string; ids:Record<string,number|null>; coverage:null|{include:string;exclude:string|null;lines:number;branches:number;functions:number}};
  sources?: {path:string;text:string}[] };
export type Config = { routeContext?: boolean; agentOutputTokens?: Partial<Record<Agent,number>>; agents: Agent[]; maxInputBytes: number; maxCalls: number; maxObservedCostUsd: number; requiredChecks: string[] };
export type Usage = { inputTokens: number; outputTokens: number; reasoningTokens?: number; costUsd: number };
export type Attempt = { n: number; status: "OK" | "RETRY" | "FAILED"; error?: string; durationMs: number; usage: Usage | null; billing: "known" | "none" | "unknown"; backoffMs?: number };
export type AgentResult = { agent: Agent; model: string; status: "COMPLETE" | "FAILED"; findings: Finding[]; durationMs: number; usage: Usage | null; error?: string; gaps: string[]; advisories?: string[]; attempts?: Attempt[]; round?: number };
export type GapClass = "MANDATORY" | "ADVISORY" | "INFORMATIONAL" | "TECHNICAL";
export type GateStatus = "FAIL" | "INCOMPLETE" | "PASS_WITH_WARNINGS" | "PASS";
export type Gap = { key: string; text: string; class: GapClass; status: "OPEN" | "RESOLVED"; raisedBy: string[]; rule?: string; resolvedBy?: string[]; reason?: string };
export type ProviderResponse = { text: string; model: string; usage: Usage | null; finishReason: string };
export interface Provider {
  readonly compact?: boolean;
  readonly reviewMaxTokens?: number;
  readonly timeoutMs?: number;
  readonly maxOutputTokens?: number;
  id: string;
  model: string;
  review(args: { agent: Agent; system: string; context: string; outputLimit?: number; config: Config }): Promise<ProviderResponse>;
}
export type AddedLine = {file:string; line:number; text:string};
