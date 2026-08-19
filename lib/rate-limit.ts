type RateLimitWindow = {
  count: number;
  resetAt: number;
};

export type RateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

// Counters live in this process only. Every instance keeps its own windows, so
// an N-instance deployment lets roughly N times the configured limit through --
// this is a first line of defence, not a distributed limiter. A shared store
// (Redis/Upstash) is required before the limits below can be treated as global.
const windows = new Map<string, RateLimitWindow>();

// A key that is never seen again after its window expires would otherwise sit
// in the map forever, so the whole map is swept on a coarse timer as well.
const SWEEP_INTERVAL_MS = 60_000;
let nextSweepAt = 0;

// The sweep only reclaims windows that have already elapsed, so it does nothing
// against a flood of *live* keys -- an attacker varying the email on every
// request creates one long-lived entry each. This ceiling bounds that. Evicting
// the oldest entry can retire a limit that is still counting, which is the
// accepted trade for a best-effort in-process limiter: bounded memory matters
// more here than perfect accounting.
const MAX_WINDOWS = 10_000;

/**
 * Records one hit against `key` and reports whether it is within `limit` per
 * `windowMs`. Fixed window: the window starts at the first hit and the counter
 * resets when it elapses.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  sweepExpiredWindows(now);

  const entry = windows.get(key);

  if (!entry || entry.resetAt <= now) {
    if (!entry) {
      evictOldestWhileFull();
    }

    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (entry.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: secondsUntil(entry.resetAt, now),
    };
  }

  entry.count += 1;

  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Reads the current state of `key` without recording a hit, for callers that
 * only count some outcomes (a failed login, say) but must reject early.
 */
export function peekRateLimit(key: string, limit: number): RateLimitResult {
  const now = Date.now();
  const entry = windows.get(key);

  if (!entry || entry.resetAt <= now || entry.count < limit) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return {
    allowed: false,
    retryAfterSeconds: secondsUntil(entry.resetAt, now),
  };
}

export function formatRetryAfter(retryAfterSeconds: number) {
  if (retryAfterSeconds < 60) {
    return `${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"}`;
  }

  const minutes = Math.ceil(retryAfterSeconds / 60);

  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** Exposed for tests: bounded growth of the window map is the point of it. */
export function rateLimitWindowCount() {
  return windows.size;
}

function evictOldestWhileFull() {
  // Map iteration is insertion-ordered, so the first key is the oldest.
  while (windows.size >= MAX_WINDOWS) {
    const oldestKey = windows.keys().next().value;

    if (oldestKey === undefined) {
      return;
    }

    windows.delete(oldestKey);
  }
}

function sweepExpiredWindows(now: number) {
  if (now < nextSweepAt) {
    return;
  }

  nextSweepAt = now + SWEEP_INTERVAL_MS;

  for (const [key, entry] of windows) {
    if (entry.resetAt <= now) {
      windows.delete(key);
    }
  }
}

function secondsUntil(resetAt: number, now: number) {
  return Math.max(1, Math.ceil((resetAt - now) / 1000));
}
