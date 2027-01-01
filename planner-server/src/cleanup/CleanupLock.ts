import { v4 as uuidv4 } from "uuid";
import { DbUtilsExecSQL } from "../utils/DbUtils";

/** metadata key holding the cross-process cleanup lease. */
export const CLEANUP_LOCK_KEY = "cleanup_lock";

/** Default lease duration: long enough for a slow run, short enough to recover. */
export const CLEANUP_LOCK_TTL_MS = 2 * 60 * 60 * 1000;

/** An ISO timestamp is always 24 characters ("YYYY-MM-DDTHH:mm:ss.sssZ"). */
const ISO_LENGTH = 24;

/**
 * Acquires the cross-process cleanup lease in the metadata table. The lease
 * value is "<expiresAtIso>|<uuid>": the insert wins when no lease exists, and
 * the conditional update takes over an expired lease (expiry < now). Returns
 * the lease token, or null when another live lease is held. SUBSTR works on
 * both SQLite and PostgreSQL.
 */
export async function CleanupLockAcquire(
  nowMs = Date.now(),
  ttlMs = CLEANUP_LOCK_TTL_MS,
): Promise<string | null> {
  const nowIso = new Date(nowMs).toISOString();
  const token = `${new Date(nowMs + ttlMs).toISOString()}|${uuidv4()}`;
  const inserted = await DbUtilsExecSQL(
    "INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
    [CLEANUP_LOCK_KEY, token],
  );
  if (inserted > 0) {
    return token;
  }
  const updated = await DbUtilsExecSQL(
    "UPDATE metadata SET value = ? WHERE key = ? AND SUBSTR(value, 1, ?) < ?",
    [token, CLEANUP_LOCK_KEY, ISO_LENGTH, nowIso],
  );
  if (updated > 0) {
    return token;
  }
  return null;
}

/**
 * Releases the lease only when it is still ours: a stale holder can never
 * clear a newer holder's lease.
 */
export async function CleanupLockRelease(token: string): Promise<void> {
  await DbUtilsExecSQL(
    "DELETE FROM metadata WHERE key = ? AND value = ?",
    [CLEANUP_LOCK_KEY, token],
  );
}
