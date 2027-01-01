/**
 * Failed-credential limiter with a bounded map (per-key cap and global key
 * cap) so attacker-controlled keys (IP | username, user ids) cannot grow
 * memory forever. A module-level registry lets the process sweep every
 * limiter on one unref'd timer.
 */
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_MAX_FAILURES_PER_IP = 30;
export const PASSWORD_CHANGE_MAX_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_TRACKED_KEYS = 10000;

export class LoginRateLimiter {
  private failures = new Map<string, number[]>();

  constructor(
    private maxFailures: number = LOGIN_MAX_FAILURES,
    private windowMs: number = LOGIN_WINDOW_MS,
    private maxKeys: number = LOGIN_MAX_TRACKED_KEYS,
  ) {}

  private recentFailures(key: string, now: number): number[] {
    const recent = (this.failures.get(key) || []).filter(
      (t) => now - t < this.windowMs,
    );
    if (recent.length === 0) {
      this.failures.delete(key);
    } else {
      this.failures.set(key, recent);
    }
    return recent;
  }

  /** Seconds before the next attempt is allowed; 0 when allowed now. */
  public retryAfterSeconds(key: string, now: number = Date.now()): number {
    const recent = this.recentFailures(key, now);
    if (recent.length < this.maxFailures) {
      return 0;
    }
    return Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000));
  }

  public registerFailure(key: string, now: number = Date.now()): void {
    const recent = this.recentFailures(key, now);
    recent.push(now);
    if (recent.length > this.maxFailures) {
      recent.splice(0, recent.length - this.maxFailures);
    }
    if (!this.failures.has(key) && this.failures.size >= this.maxKeys) {
      this.sweep(now);
      while (this.failures.size >= this.maxKeys) {
        const oldestKey = this.failures.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.failures.delete(oldestKey);
      }
    }
    this.failures.set(key, recent);
  }

  public reset(key: string): void {
    this.failures.delete(key);
  }

  /**
   * Drops expired timestamps and deletes the keys that have none left.
   * Returns the number of removed keys.
   */
  public sweep(now: number = Date.now()): number {
    let removed = 0;
    for (const [key, timestamps] of this.failures) {
      const recent = timestamps.filter((t) => now - t < this.windowMs);
      if (recent.length === 0) {
        this.failures.delete(key);
        removed++;
      } else {
        this.failures.set(key, recent);
      }
    }
    return removed;
  }

  /** Number of keys currently tracked (test helper). */
  public size(): number {
    return this.failures.size;
  }

  public clear(): void {
    this.failures.clear();
  }
}

const registeredLimiters: LoginRateLimiter[] = [];
let sweepTimer: ReturnType<typeof setInterval> | null = null;

/** Creates a limiter and registers it for the shared sweep timer. */
export function LoginRateLimiterCreate(
  maxFailures: number = LOGIN_MAX_FAILURES,
  windowMs: number = LOGIN_WINDOW_MS,
  maxKeys: number = LOGIN_MAX_TRACKED_KEYS,
): LoginRateLimiter {
  const limiter = new LoginRateLimiter(maxFailures, windowMs, maxKeys);
  registeredLimiters.push(limiter);
  return limiter;
}

/**
 * Periodically prunes every registered limiter so attacker-controlled keys
 * cannot accumulate forever. The timer never blocks process exit and starting
 * it twice is a no-op.
 */
export function LoginRateLimiterStartSweep(
  intervalMs: number = LOGIN_WINDOW_MS,
): void {
  if (sweepTimer) {
    return;
  }
  sweepTimer = setInterval(() => {
    for (const limiter of registeredLimiters) {
      limiter.sweep();
    }
  }, intervalMs);
  sweepTimer.unref?.();
}

/** Clears every registered limiter (test helper). */
export function LoginRateLimiterResetAll(): void {
  for (const limiter of registeredLimiters) {
    limiter.clear();
  }
}
