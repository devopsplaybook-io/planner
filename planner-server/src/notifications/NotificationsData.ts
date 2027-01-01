import {
  DbUtilsExecSQL,
  DbUtilsGetType,
  DbUtilsQuerySQL,
  DbUtilsQuerySQLIn,
} from "../utils/DbUtils";

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionRecord {
  userId: string;
  endpoint: string;
  keys: PushSubscriptionKeys;
  dateCreated: string;
}

function col(name: string): string {
  return DbUtilsGetType() === "postgres" ? `"${name}"` : name;
}

export async function NotificationsDataAddSubscription(
  userId: string,
  endpoint: string,
  keys: PushSubscriptionKeys,
): Promise<void> {
  const dateCreated = new Date().toISOString();
  if (DbUtilsGetType() === "postgres") {
    await DbUtilsExecSQL(
      `INSERT INTO push_subscriptions ("userId", "endpoint", "keys", "dateCreated") VALUES (?, ?, ?, ?)
       ON CONFLICT ("endpoint") DO UPDATE SET "userId" = EXCLUDED."userId", "keys" = EXCLUDED."keys"`,
      [userId, endpoint, JSON.stringify(keys), dateCreated],
    );
  } else {
    await DbUtilsExecSQL(
      "INSERT OR REPLACE INTO push_subscriptions (userId, endpoint, keys, dateCreated) VALUES (?, ?, ?, ?)",
      [userId, endpoint, JSON.stringify(keys), dateCreated],
    );
  }
}

export async function NotificationsDataDeleteSubscription(
  userId: string,
  endpoint: string,
): Promise<void> {
  await DbUtilsExecSQL(
    `DELETE FROM push_subscriptions WHERE ${col("endpoint")} = ? AND ${col("userId")} = ?`,
    [endpoint, userId],
  );
}

export async function NotificationsDataDeleteSubscriptionByEndpoint(
  endpoint: string,
): Promise<void> {
  await DbUtilsExecSQL(
    `DELETE FROM push_subscriptions WHERE ${col("endpoint")} = ?`,
    [endpoint],
  );
}

export async function NotificationsDataListSubscriptions(): Promise<
  PushSubscriptionRecord[]
> {
  const rows = await DbUtilsQuerySQL(
    `SELECT ${col("userId")} AS "userId", ${col("endpoint")} AS "endpoint", ${col("keys")} AS "keys", ${col("dateCreated")} AS "dateCreated" FROM push_subscriptions`,
  );
  const subscriptions: PushSubscriptionRecord[] = [];
  for (const row of rows) {
    subscriptions.push({
      userId: row.userId as string,
      endpoint: row.endpoint as string,
      keys:
        typeof row.keys === "string"
          ? JSON.parse(row.keys)
          : (row.keys as PushSubscriptionKeys),
      dateCreated: row.dateCreated as string,
    });
  }
  return subscriptions;
}

/** Subscriptions of a single user, for targeted notifications (e.g. task updates). */
export async function NotificationsDataListSubscriptionsByUser(
  userId: string,
): Promise<PushSubscriptionRecord[]> {
  const rows = await DbUtilsQuerySQL(
    `SELECT ${col("userId")} AS "userId", ${col("endpoint")} AS "endpoint", ${col("keys")} AS "keys", ${col("dateCreated")} AS "dateCreated" FROM push_subscriptions WHERE ${col("userId")} = ?`,
    [userId],
  );
  return rows.map(toSubscriptionRecord);
}

/** Subscriptions of several users in one chunked query, grouped per user. */
export async function NotificationsDataListSubscriptionsByUsers(
  userIds: string[],
): Promise<Map<string, PushSubscriptionRecord[]>> {
  const byUser = new Map<string, PushSubscriptionRecord[]>();
  const rows = await DbUtilsQuerySQLIn(
    `SELECT ${col("userId")} AS "userId", ${col("endpoint")} AS "endpoint", ${col("keys")} AS "keys", ${col("dateCreated")} AS "dateCreated" FROM push_subscriptions WHERE ${col("userId")} IN (:ids)`,
    userIds,
  );
  for (const row of rows) {
    const record = toSubscriptionRecord(row);
    const list = byUser.get(record.userId) ?? [];
    list.push(record);
    byUser.set(record.userId, list);
  }
  return byUser;
}

function toSubscriptionRecord(
  row: Record<string, unknown>,
): PushSubscriptionRecord {
  return {
    userId: row.userId as string,
    endpoint: row.endpoint as string,
    keys:
      typeof row.keys === "string"
        ? JSON.parse(row.keys)
        : (row.keys as PushSubscriptionKeys),
    dateCreated: row.dateCreated as string,
  };
}

/**
 * Records that a notification was sent for a task/due date/kind to one
 * recipient over one channel. Returns true if the entry was created by this
 * call (first sender wins), false if it already existed.
 */
export async function NotificationsDataLogSent(
  taskId: string,
  dueDate: string,
  kind: string,
  userId: string,
  channel: string,
): Promise<boolean> {
  let changes: number;
  if (DbUtilsGetType() === "postgres") {
    changes = await DbUtilsExecSQL(
      `INSERT INTO push_notifications_log ("taskId", "dueDate", "kind", "userId", "channel", "dateSent") VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      [taskId, dueDate, kind, userId, channel, new Date().toISOString()],
    );
  } else {
    changes = await DbUtilsExecSQL(
      "INSERT OR IGNORE INTO push_notifications_log (taskId, dueDate, kind, userId, channel, dateSent) VALUES (?, ?, ?, ?, ?, ?)",
      [taskId, dueDate, kind, userId, channel, new Date().toISOString()],
    );
  }
  return changes > 0;
}

/** Releases a claim so a later run retries the delivery. */
export async function NotificationsDataReleaseSent(
  taskId: string,
  dueDate: string,
  kind: string,
  userId: string,
  channel: string,
): Promise<void> {
  await DbUtilsExecSQL(
    `DELETE FROM push_notifications_log WHERE ${col("taskId")} = ? AND ${col("dueDate")} = ? AND ${col("kind")} = ? AND ${col("userId")} = ? AND ${col("channel")} = ?`,
    [taskId, dueDate, kind, userId, channel],
  );
}

/** Removes log rows sent before the given ISO timestamp; returns the count. */
export async function NotificationsDataPruneLog(
  olderThanIso: string,
): Promise<number> {
  return DbUtilsExecSQL(
    `DELETE FROM push_notifications_log WHERE ${col("dateSent")} < ?`,
    [olderThanIso],
  );
}

/** Assignee user ids per task id, for the given candidate tasks. */
export async function NotificationsDataListAssigneesByTaskIds(
  taskIds: string[],
): Promise<Map<string, string[]>> {
  const assigneesByTask = new Map<string, string[]>();
  const rows = await DbUtilsQuerySQLIn(
    `SELECT ${col("taskId")} AS "taskId", ${col("userId")} AS "userId" FROM task_assignees WHERE ${col("taskId")} IN (:ids)`,
    taskIds,
  );
  for (const row of rows) {
    const userIds = assigneesByTask.get(row.taskId as string) ?? [];
    userIds.push(row.userId as string);
    assigneesByTask.set(row.taskId as string, userIds);
  }
  return assigneesByTask;
}

/**
 * Visible project ids for several users in one query: public projects are
 * visible to every user, projects the user is a member of only to that user
 * (mirrors LIST_VISIBLE_PROJECTS in ProjectsData). Returns one set per
 * requested user id.
 */
export async function NotificationsDataListVisibleProjectIdsForUsers(
  userIds: string[],
): Promise<Map<string, Set<string>>> {
  const visibleByUser = new Map<string, Set<string>>();
  if (userIds.length === 0) {
    return visibleByUser;
  }
  for (const userId of userIds) {
    visibleByUser.set(userId, new Set());
  }
  const rows = await DbUtilsQuerySQLIn(
    `SELECT ${col("id")} AS "projectId", NULL AS "userId" FROM projects WHERE ${col("visibility")} = 'public'
     UNION ALL
     SELECT ${col("projectId")} AS "projectId", ${col("userId")} AS "userId" FROM project_users WHERE ${col("userId")} IN (:ids)`,
    userIds,
  );
  for (const row of rows) {
    const projectId = row.projectId as string;
    const userId = row.userId as string | null;
    if (userId === null) {
      for (const set of visibleByUser.values()) {
        set.add(projectId);
      }
    } else {
      visibleByUser.get(userId)?.add(projectId);
    }
  }
  return visibleByUser;
}
