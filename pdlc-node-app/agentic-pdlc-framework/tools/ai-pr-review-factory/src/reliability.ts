import type { Policy } from "./policy.ts";

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Exponential backoff: backoffMs * factor^attempt, capped. attempt 0 is the first retry. */
export function backoffMs(attempt: number, r: Policy["reliability"]): number {
  return Math.min(r.maxBackoffMs, Math.round(r.backoffMs * r.backoffFactor ** attempt));
}

/**
 * Only errors the provider rejected before doing work are safe to retry: no usage was
 * billed. Timeouts and unknown failures may have been billed, so they fail closed.
 */
export class ProviderRejected extends Error {}
export const isUnbilled = (error: unknown) => error instanceof ProviderRejected;
