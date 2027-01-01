import { v4 as uuidv4 } from "uuid";
import { DbUtilsExecSQL, DbUtilsQuerySQL } from "../utils/DbUtils";

export type DictationAppliedActionStatus = "pending" | "applied" | "failed";

/**
 * One row of an applied/attempted action batch. `beforeJson` holds the undo
 * snapshot and is never exposed by an API view.
 */
export interface DictationAppliedActionRecord {
  id: string;
  jobId: string;
  userId: string;
  requestId: string;
  actionIndex: number;
  type: string;
  status: DictationAppliedActionStatus;
  targetId: string | null;
  targetType: string | null;
  error: string | null;
  beforeJson: string | null;
  undoneAt: string | null;
  dateCreated: string;
}

export interface DictationActionReserveInput {
  jobId: string;
  userId: string;
  requestId: string;
  actionIndex: number;
  type: string;
}

export interface DictationActionFinalizeInput extends DictationActionReserveInput {
  status: "applied" | "failed";
  targetId?: string | null;
  targetType?: string | null;
  error?: string | null;
  beforeJson?: string | null;
}

const SELECT_COLUMNS = `"id", "jobId", "userId", "requestId", "actionIndex",
  "type", "status", "targetId", "targetType", "error", "beforeJson",
  "undoneAt", "dateCreated"`;

function mapRow(row: Record<string, unknown>): DictationAppliedActionRecord {
  return {
    id: String(row.id),
    jobId: String(row.jobId),
    userId: String(row.userId),
    requestId: String(row.requestId),
    actionIndex: Number(row.actionIndex),
    type: String(row.type),
    status: String(row.status) as DictationAppliedActionStatus,
    targetId: (row.targetId as string) ?? null,
    targetType: (row.targetType as string) ?? null,
    error: (row.error as string) ?? null,
    beforeJson: (row.beforeJson as string) ?? null,
    undoneAt: (row.undoneAt as string) ?? null,
    dateCreated: String(row.dateCreated),
  };
}

/**
 * Reserves the (jobId, requestId, actionIndex) slot with a pending row before
 * any side effect runs. Returns true only for the caller that inserted the
 * row; concurrent duplicates get false and must not apply the action.
 */
export async function DictationActionDataReserve(
  input: DictationActionReserveInput,
): Promise<boolean> {
  const changes = await DbUtilsExecSQL(
    `INSERT INTO dictation_job_actions
      ("id", "jobId", "userId", "requestId", "actionIndex", "type", "status",
       "targetId", "targetType", "error", "beforeJson", "undoneAt", "dateCreated")
     VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, NULL, ?)
     ON CONFLICT ("jobId", "requestId", "actionIndex") DO NOTHING`,
    [
      uuidv4(),
      input.jobId,
      input.userId,
      input.requestId,
      input.actionIndex,
      input.type,
      new Date().toISOString(),
    ],
  );
  return changes > 0;
}

/**
 * Writes the final outcome of a reserved action. Only a pending row is
 * updated, so an already finalized row is never overwritten and a late
 * duplicate finalize is a no-op.
 */
export async function DictationActionDataFinalize(
  input: DictationActionFinalizeInput,
): Promise<void> {
  await DbUtilsExecSQL(
    `INSERT INTO dictation_job_actions
      ("id", "jobId", "userId", "requestId", "actionIndex", "type", "status",
       "targetId", "targetType", "error", "beforeJson", "undoneAt", "dateCreated")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT ("jobId", "requestId", "actionIndex") DO UPDATE SET
       "status" = excluded."status",
       "targetId" = excluded."targetId",
       "targetType" = excluded."targetType",
       "error" = excluded."error",
       "beforeJson" = excluded."beforeJson"
     WHERE dictation_job_actions."status" = 'pending'`,
    [
      uuidv4(),
      input.jobId,
      input.userId,
      input.requestId,
      input.actionIndex,
      input.type,
      input.status,
      input.targetId ?? null,
      input.targetType ?? null,
      input.error ?? null,
      input.beforeJson ?? null,
      new Date().toISOString(),
    ],
  );
}

export async function DictationActionDataListByRequest(
  jobId: string,
  requestId: string,
): Promise<DictationAppliedActionRecord[]> {
  const rows = await DbUtilsQuerySQL(
    `SELECT ${SELECT_COLUMNS} FROM dictation_job_actions
     WHERE "jobId" = ? AND "requestId" = ?
     ORDER BY "actionIndex" ASC`,
    [jobId, requestId],
  );
  return rows.map(mapRow);
}

export async function DictationActionDataListForJob(
  jobId: string,
): Promise<DictationAppliedActionRecord[]> {
  const rows = await DbUtilsQuerySQL(
    `SELECT ${SELECT_COLUMNS} FROM dictation_job_actions
     WHERE "jobId" = ? AND "status" <> 'pending'
     ORDER BY "dateCreated" ASC, "actionIndex" ASC`,
    [jobId],
  );
  return rows.map(mapRow);
}

export async function DictationActionDataMarkUndone(
  id: string,
  undoneAt: string,
): Promise<void> {
  await DbUtilsExecSQL(
    'UPDATE dictation_job_actions SET "undoneAt" = ? WHERE "id" = ?',
    [undoneAt, id],
  );
}
