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
export class ProviderRejected extends Error {
  status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
  /** Rate limits, timeouts and server errors may clear. Bad keys and missing credits will not. */
  get retryable() { return this.status === undefined || [408, 409, 425, 429].includes(this.status) || this.status >= 500; }
  /** Every further request would fail the same way, so stop asking. */
  get fatal() { return this.status === 401 || this.status === 402 || this.status === 403; }
}
export const isUnbilled = (error: unknown) => error instanceof ProviderRejected;
