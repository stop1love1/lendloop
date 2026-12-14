export const MAX_DELIVERY_ATTEMPTS = 5;
export const BASE_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 15 * 60_000;

/**
 * Exponential backoff: 30s, 60s, 120s, 240s ... capped, with up to 20% jitter
 * so many failed events don't retry in lockstep.
 */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_DELAY_MS);
  return Math.round(exp * (1 + 0.2 * random()));
}

/** Retry network errors, 408, 429 and 5xx. Other 4xx (e.g. 401 bad signature) won't fix themselves. */
export function isRetryable(httpStatus: number | undefined): boolean {
  if (httpStatus === undefined) return true;
  return httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
}

export function shouldRetry(attempt: number, httpStatus: number | undefined): boolean {
  return attempt < MAX_DELIVERY_ATTEMPTS && isRetryable(httpStatus);
}
