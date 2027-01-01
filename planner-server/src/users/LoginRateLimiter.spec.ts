import {
  LOGIN_MAX_TRACKED_KEYS,
  LoginRateLimiter,
  LoginRateLimiterCreate,
  LoginRateLimiterResetAll,
  LoginRateLimiterStartSweep,
} from "./LoginRateLimiter";

describe("LoginRateLimiter", () => {
  it("should allow requests below the failure limit", () => {
    const limiter = new LoginRateLimiter(3, 1000);
    limiter.registerFailure("k", 0);
    limiter.registerFailure("k", 0);
    expect(limiter.retryAfterSeconds("k", 0)).toBe(0);
  });

  it("should block at the limit and report the retry delay", () => {
    const limiter = new LoginRateLimiter(2, 60000);
    limiter.registerFailure("k", 0);
    limiter.registerFailure("k", 1000);
    const retry = limiter.retryAfterSeconds("k", 1000);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
  });

  it("should forget failures outside the window", () => {
    const limiter = new LoginRateLimiter(1, 1000);
    limiter.registerFailure("k", 0);
    expect(limiter.retryAfterSeconds("k", 500)).toBeGreaterThan(0);
    expect(limiter.retryAfterSeconds("k", 2000)).toBe(0);
  });

  it("should clear the key on reset (successful login)", () => {
    const limiter = new LoginRateLimiter(1, 60000);
    limiter.registerFailure("k", 0);
    limiter.reset("k");
    expect(limiter.retryAfterSeconds("k", 0)).toBe(0);
  });

  it("should keep different keys independent", () => {
    const limiter = new LoginRateLimiter(1, 60000);
    limiter.registerFailure("a", 0);
    expect(limiter.retryAfterSeconds("b", 0)).toBe(0);
  });

  it("should sweep fully expired keys and keep recent ones", () => {
    const limiter = new LoginRateLimiter(2, 1000);
    limiter.registerFailure("old|alice", 1000);
    limiter.registerFailure("fresh|bob", 5000);
    expect(limiter.size()).toBe(2);

    expect(limiter.sweep(4500)).toBe(1);
    expect(limiter.size()).toBe(1);

    // The fresh key was not pruned and is still usable
    expect(limiter.retryAfterSeconds("fresh|bob", 4500)).toBe(0);
    limiter.registerFailure("fresh|bob", 4500);
    expect(limiter.retryAfterSeconds("fresh|bob", 4500)).toBeGreaterThan(0);
  });

  it("should keep a fresh lockout after a sweep", () => {
    const limiter = new LoginRateLimiter(2, 60000);
    limiter.registerFailure("ip|carol", 1000);
    limiter.registerFailure("ip|carol", 2000);

    expect(limiter.sweep(2500)).toBe(0);
    expect(limiter.size()).toBe(1);
    expect(limiter.retryAfterSeconds("ip|carol", 2500)).toBeGreaterThan(0);
  });

  it("should keep at most maxFailures timestamps per key", () => {
    const limiter = new LoginRateLimiter(2, 100000);
    limiter.registerFailure("k", 0);
    limiter.registerFailure("k", 50000);
    limiter.registerFailure("k", 60000);
    // Only the two newest failures remain, so the lockout is measured from
    // t=50000 (90 s left) rather than the dropped t=0 (40 s left).
    expect(limiter.retryAfterSeconds("k", 60000)).toBe(90);
  });

  it("should evict oldest keys when the tracked key cap is reached", () => {
    const limiter = new LoginRateLimiter(2, 60000, 3);
    limiter.registerFailure("first", 0);
    limiter.registerFailure("second", 1);
    limiter.registerFailure("third", 2);
    expect(limiter.size()).toBe(3);

    limiter.registerFailure("fourth", 3);
    expect(limiter.size()).toBe(3);
    // The oldest key was evicted, the newer ones remain
    expect(limiter.retryAfterSeconds("first", 3)).toBe(0);
    expect(limiter.retryAfterSeconds("second", 3)).toBe(0);
    limiter.registerFailure("second", 4);
    expect(limiter.retryAfterSeconds("second", 4)).toBeGreaterThan(0);
  });

  it("should update an existing key without evicting others at the cap", () => {
    const limiter = new LoginRateLimiter(2, 60000, 2);
    limiter.registerFailure("a", 0);
    limiter.registerFailure("b", 0);
    limiter.registerFailure("a", 1);
    expect(limiter.size()).toBe(2);
    limiter.registerFailure("b", 2);
    expect(limiter.retryAfterSeconds("b", 2)).toBeGreaterThan(0);
  });

  it("should default the tracked key cap", () => {
    expect(LOGIN_MAX_TRACKED_KEYS).toBe(10000);
  });

  it("should register created limiters for shared sweeps", () => {
    jest.useFakeTimers();
    try {
      const limiter = LoginRateLimiterCreate(2, 1000);
      limiter.registerFailure("k");
      limiter.registerFailure("k");
      expect(limiter.retryAfterSeconds("k")).toBeGreaterThan(0);
      LoginRateLimiterResetAll();
      expect(limiter.retryAfterSeconds("k")).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("should sweep registered limiters on the shared interval", () => {
    jest.useFakeTimers();
    try {
      const limiter = LoginRateLimiterCreate(2, 1000);
      LoginRateLimiterStartSweep(1000);
      LoginRateLimiterStartSweep(1000);
      limiter.registerFailure("k");
      expect(limiter.size()).toBe(1);
      jest.advanceTimersByTime(1000);
      expect(limiter.size()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
