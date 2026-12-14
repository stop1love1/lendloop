import { describe, expect, it } from "vitest";
import { MAX_DELIVERY_ATTEMPTS, MAX_DELAY_MS, backoffDelayMs, isRetryable, shouldRetry } from "../convex/lib/retry";

describe("backoffDelayMs", () => {
  it("doubles each attempt without jitter", () => {
    const noJitter = () => 0;
    expect([1, 2, 3, 4].map((a) => backoffDelayMs(a, noJitter))).toEqual([30_000, 60_000, 120_000, 240_000]);
  });

  it("caps the delay and adds at most 20% jitter", () => {
    expect(backoffDelayMs(20, () => 0)).toBe(MAX_DELAY_MS);
    expect(backoffDelayMs(1, () => 1)).toBe(36_000);
  });
});

describe("retry policy", () => {
  it("retries network errors, 408, 429 and 5xx, but not other 4xx", () => {
    expect(isRetryable(undefined)).toBe(true);
    expect(isRetryable(503)).toBe(true);
    expect(isRetryable(429)).toBe(true);
    expect(isRetryable(401)).toBe(false);
    expect(isRetryable(400)).toBe(false);
  });

  it("stops after the maximum number of attempts", () => {
    expect(shouldRetry(MAX_DELIVERY_ATTEMPTS - 1, 500)).toBe(true);
    expect(shouldRetry(MAX_DELIVERY_ATTEMPTS, 500)).toBe(false);
  });
});
