import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkRateLimit,
  formatRetryAfter,
  peekRateLimit,
  rateLimitWindowCount,
} from "./rate-limit";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checkRateLimit", () => {
  it("allows hits up to the limit and blocks the next one", () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(checkRateLimit("allow", 3, 60_000).allowed).toBe(true);
    }

    expect(checkRateLimit("allow", 3, 60_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
  });

  it("reports the seconds left in the window", () => {
    checkRateLimit("retry-after", 1, 60_000);
    vi.setSystemTime(30_500);

    expect(checkRateLimit("retry-after", 1, 60_000).retryAfterSeconds).toBe(30);
  });

  it("starts a fresh window once the previous one elapses", () => {
    checkRateLimit("window", 1, 60_000);
    expect(checkRateLimit("window", 1, 60_000).allowed).toBe(false);

    vi.setSystemTime(60_000);

    expect(checkRateLimit("window", 1, 60_000).allowed).toBe(true);
  });

  it("keys buckets independently", () => {
    checkRateLimit("first", 1, 60_000);

    expect(checkRateLimit("second", 1, 60_000).allowed).toBe(true);
  });

  it("evicts expired windows instead of growing forever", () => {
    for (let index = 0; index < 500; index += 1) {
      checkRateLimit(`evict-${index}`, 1, 1_000);
    }

    expect(rateLimitWindowCount()).toBeGreaterThanOrEqual(500);

    vi.setSystemTime(120_000);
    checkRateLimit("evict-survivor", 1, 60_000);

    expect(rateLimitWindowCount()).toBe(1);
  });
});

describe("peekRateLimit", () => {
  it("does not consume the allowance", () => {
    peekRateLimit("peek", 1);
    peekRateLimit("peek", 1);

    expect(checkRateLimit("peek", 1, 60_000).allowed).toBe(true);
  });

  it("reports a bucket that is already exhausted", () => {
    checkRateLimit("peek-blocked", 1, 60_000);

    expect(peekRateLimit("peek-blocked", 1)).toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
  });
});

describe("formatRetryAfter", () => {
  it("keeps sub-minute delays in seconds", () => {
    expect(formatRetryAfter(45)).toBe("45 seconds");
  });

  it("rounds longer delays up to whole minutes", () => {
    expect(formatRetryAfter(60)).toBe("1 minute");
    expect(formatRetryAfter(61)).toBe("2 minutes");
  });
});
