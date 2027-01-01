import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Config } from "../Config";
import {
  DbUtilsClose,
  DbUtilsExecSQL,
  DbUtilsInit,
  DbUtilsQuerySQL,
} from "../utils/DbUtils";
import {
  CLEANUP_LOCK_KEY,
  CleanupLockAcquire,
  CleanupLockRelease,
} from "./CleanupLock";

async function lockValue(): Promise<string | null> {
  const rows = await DbUtilsQuerySQL(
    "SELECT value FROM metadata WHERE key = ?",
    [CLEANUP_LOCK_KEY],
  );
  return rows.length > 0 ? (rows[0].value as string) : null;
}

describe("CleanupLock", () => {
  const rootDir = path.join(os.tmpdir(), `planner-cleanup-lock-${Date.now()}`);

  beforeEach(async () => {
    await fs.remove(rootDir);
    await fs.ensureDir(rootDir);
    const config = new Config();
    config.DATA_DIR = rootDir;
    await DbUtilsInit(config);
    await DbUtilsExecSQL(
      "CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT)",
      [],
    );
  });

  afterEach(async () => {
    await DbUtilsClose();
    await fs.remove(rootDir);
  });

  it("should acquire once, reject a second holder and allow reacquire after release", async () => {
    const first = await CleanupLockAcquire();
    expect(first).toBeTruthy();
    expect(await lockValue()).toBe(first);

    const second = await CleanupLockAcquire();
    expect(second).toBeNull();

    await CleanupLockRelease(first!);
    expect(await lockValue()).toBeNull();

    const third = await CleanupLockAcquire();
    expect(third).toBeTruthy();
    expect(third).not.toBe(first);
  });

  it("should take over an expired lease", async () => {
    const now = Date.now();
    const first = await CleanupLockAcquire(now, 1000);
    expect(first).toBeTruthy();
    // Lease expires at now + 1000; acquire later with a different clock
    const taken = await CleanupLockAcquire(now + 5000, 1000);
    expect(taken).toBeTruthy();
    expect(taken).not.toBe(first);
    expect(await lockValue()).toBe(taken);
  });

  it("should not touch a live lease from another clock", async () => {
    const now = Date.now();
    const first = await CleanupLockAcquire(now, 60_000);
    expect(first).toBeTruthy();
    const blocked = await CleanupLockAcquire(now + 1000, 60_000);
    expect(blocked).toBeNull();
    expect(await lockValue()).toBe(first);
  });

  it("should not release a newer holder's lease with a stale token", async () => {
    const now = Date.now();
    const stale = await CleanupLockAcquire(now, 1000);
    expect(stale).toBeTruthy();
    const fresh = await CleanupLockAcquire(now + 5000, 60_000);
    expect(fresh).toBeTruthy();

    await CleanupLockRelease(stale!);
    expect(await lockValue()).toBe(fresh);

    await CleanupLockRelease(fresh!);
    expect(await lockValue()).toBeNull();
  });
});
