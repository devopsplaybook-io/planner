import {
  Task,
  TaskComment,
  TaskDependency,
} from "../model/Task";
import {
  DbUtilsExecSQL,
  DbUtilsQuerySQL,
  DbUtilsQuerySQLIn,
  DbUtilsGetType,
  DbUtilsTransaction,
} from "../utils/DbUtils";
export { buildInPlaceholders } from "../utils/DbUtils";
import { visibleProjectsCondition } from "../projects/ProjectVisibility";
import { removeFilesQuietly } from "../utils/FileUtils";

export async function TasksDataGet(id: string): Promise<Task> {
  const rows = await DbUtilsQuerySQL(SQL_QUERIES.GET_TASK[DbUtilsGetType()], [
    id,
  ]);
  if (rows.length === 0) {
    return null;
  }
  const tasks = await enrichTasks(rows);
  return tasks[0];
}

export interface TaskListFilters {
  projectId?: string;
  /** Subtree filter: matches tasks in any of these projects (IN). */
  projectIds?: string[];
  doneSince?: string;
  /** When true, restricts results to tasks that have a due date. */
  hasDueDate?: boolean;
  /** Inclusive lower bound on the ISO due date ("YYYY-MM-DD"). */
  dueFrom?: string;
  /** Inclusive upper bound on the ISO due date ("YYYY-MM-DD"). */
  dueTo?: string;
  /** Case-insensitive substring matched against title and description. */
  q?: string;
  /** Matches tasks assigned to this user, in all statuses (EXISTS). */
  assigneeUserId?: string;
  /** Matches tasks carrying every listed label (one EXISTS per label). */
  labels?: string[];
  /** When set, restricts results to projects visible to this user (non-admin viewers). */
  visibleTo?: { userId: string };
  /** Maximum number of rows returned (pagination). */
  limit?: number;
  offset?: number;
  /** Result ordering; defaults to dateCreated DESC. */
  orderBy?: "dateCreated" | "dueDate";
}

/**
 * Builds the task list query for the given filters. Pure so it can be
 * unit-tested for both SQL dialects without a database. Placeholders use
 * SQLite "?" style — DbUtilsQuerySQL converts them to $n for postgres.
 */
export function buildListTasksQuery(
  filters: TaskListFilters,
  dbType: "sqlite" | "postgres" = DbUtilsGetType(),
): { sql: string; params: unknown[] } {
  const quote = (name: string) =>
    dbType === "postgres" ? `"${name}"` : name;
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (filters.projectId) {
    conditions.push(`${quote("projectId")} = ?`);
    params.push(filters.projectId);
  }
  if (filters.projectIds && filters.projectIds.length > 0) {
    const placeholders = filters.projectIds.map(() => "?").join(", ");
    conditions.push(`${quote("projectId")} IN (${placeholders})`);
    params.push(...filters.projectIds);
  }
  if (filters.doneSince) {
    // Non-Done tasks always pass; Done tasks must have been updated since
    // the cutoff (dateUpdated is always populated by INSERT/UPDATE/TOUCH)
    conditions.push(
      `(${quote("status")} != ? OR ${quote("dateUpdated")} >= ?)`,
    );
    params.push("Done", filters.doneSince);
  }
  if (filters.hasDueDate) {
    conditions.push(`${quote("dueDate")} IS NOT NULL`);
  }
  if (filters.dueFrom) {
    // ISO dates compare lexicographically, so a plain string range works on
    // both engines without any date parsing.
    conditions.push(`${quote("dueDate")} >= ?`);
    params.push(filters.dueFrom);
  }
  if (filters.dueTo) {
    conditions.push(`${quote("dueDate")} <= ?`);
    params.push(filters.dueTo);
  }
  const term = filters.q?.trim();
  if (term) {
    // LIKE is case-insensitive for ASCII in sqlite; postgres needs ILIKE.
    // User-supplied wildcards and the escape character are neutralized so
    // they match literally.
    const like = dbType === "postgres" ? "ILIKE" : "LIKE";
    const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push(
      `(${quote("title")} ${like} ? ESCAPE '\\' OR ${quote("description")} ${like} ? ESCAPE '\\')`,
    );
    params.push(pattern, pattern);
  }
  if (filters.assigneeUserId) {
    conditions.push(
      `EXISTS (SELECT 1 FROM ${quote("task_assignees")} ta WHERE ta.${quote("taskId")} = tasks.${quote("id")} AND ta.${quote("userId")} = ?)`,
    );
    params.push(filters.assigneeUserId);
  }
  if (filters.labels && filters.labels.length > 0) {
    // One EXISTS per label so only tasks carrying every listed label match
    // (AND semantics), regardless of duplicate rows in task_labels
    for (const label of filters.labels) {
      conditions.push(
        `EXISTS (SELECT 1 FROM ${quote("task_labels")} tl WHERE tl.${quote("taskId")} = tasks.${quote("id")} AND tl.${quote("name")} = ?)`,
      );
      params.push(label);
    }
  }
  if (filters.visibleTo) {
    const visibility = visibleProjectsCondition(filters.visibleTo.userId, dbType);
    conditions.push(visibility.sql);
    params.push(...visibility.params);
  }
  const whereClause =
    conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
  let limitClause = "";
  if (typeof filters.limit === "number" && filters.limit > 0) {
    limitClause = ` LIMIT ?`;
    params.push(filters.limit);
    if (typeof filters.offset === "number" && filters.offset > 0) {
      limitClause += ` OFFSET ?`;
      params.push(filters.offset);
    }
  }
  const orderClause =
    filters.orderBy === "dueDate"
      ? ` ORDER BY ${quote("dueDate")} ASC`
      : ` ORDER BY ${quote("dateCreated")} DESC`;
  return {
    sql: `SELECT * FROM tasks${whereClause}${orderClause}${limitClause}`,
    params,
  };
}

export async function TasksDataList(
  filters: TaskListFilters = {},
  fields?: ReadonlySet<string>,
): Promise<Task[]> {
  const { sql, params } = buildListTasksQuery(filters);
  const rows = await DbUtilsQuerySQL(sql, params);
  return enrichTasks(rows, fields);
}

/**
 * Inserts the task and its children (assignees, labels, dependencies) in
 * one transaction: a failing child leaves no task row behind.
 */
export async function TasksDataAdd(task: Task): Promise<void> {
  await DbUtilsTransaction(async () => {
    await DbUtilsExecSQL(SQL_QUERIES.INSERT_TASK[DbUtilsGetType()], [
      task.id,
      task.projectId,
      task.title,
      task.description,
      task.status,
      task.priority,
      task.dueDate || null,
      JSON.stringify(task.checklist),
      task.dateCreated,
      task.dateUpdated,
    ]);
    for (const assignee of task.assignees) {
      await addAssignee(task.id, assignee.userId);
    }
    for (const label of task.labels) {
      await addLabel(task.id, label);
    }
    for (const dependency of task.dependencies) {
      await addDependency(task.id, dependency.taskId);
    }
  });
}

export async function TasksDataUpdate(task: Task): Promise<void> {
  task.dateUpdated = new Date().toISOString();
  await DbUtilsExecSQL(SQL_QUERIES.UPDATE_TASK[DbUtilsGetType()], [
    task.title,
    task.description,
    task.status,
    task.priority,
    task.dueDate || null,
    JSON.stringify(task.checklist),
    task.dateUpdated,
    task.projectId,
    task.id,
  ]);
}

/**
 * Bumps dateUpdated without changing the task fields. Called after
 * sub-resource mutations (comments, assignees, labels, attachments) so
 * clients polling for task changes see them too.
 */
export async function TasksDataTouch(taskId: string): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.TOUCH_TASK[DbUtilsGetType()], [
    new Date().toISOString(),
    taskId,
  ]);
}

/**
 * Deletes the task, its child rows (in one transaction) and the attachment
 * files on disk.
 */
export async function TasksDataDelete(id: string): Promise<void> {
  const attachments = await getAttachments([id]);
  await DbUtilsTransaction(async () => {
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_LABELS[DbUtilsGetType()], [
      id,
    ]);
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_ASSIGNEES[DbUtilsGetType()], [
      id,
    ]);
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_COMMENTS[DbUtilsGetType()], [
      id,
    ]);
    await DbUtilsExecSQL(
      SQL_QUERIES.DELETE_TASK_ATTACHMENTS[DbUtilsGetType()],
      [id],
    );
    // Dependencies are removed from both sides: the rows the task declares
    // and the rows declaring the task (the foreign keys also cascade, but
    // the explicit deletes keep the behavior identical on every dialect).
    await DbUtilsExecSQL(
      SQL_QUERIES.DELETE_TASK_DEPENDENCIES[DbUtilsGetType()],
      [id],
    );
    await DbUtilsExecSQL(
      SQL_QUERIES.DELETE_TASK_DEPENDENCIES_REVERSE[DbUtilsGetType()],
      [id],
    );
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK[DbUtilsGetType()], [id]);
  });
  await removeFilesQuietly(attachments.map((a) => a.filePath));
}

// ==================== ASSIGNEES ====================

export async function addAssignee(
  taskId: string,
  userId: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_ASSIGNEE[DbUtilsGetType()], [
    taskId,
    userId,
  ]);
}

export async function removeAssignee(
  taskId: string,
  userId: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_ASSIGNEE[DbUtilsGetType()], [
    taskId,
    userId,
  ]);
}

/**
 * Replaces the task assignees atomically: the clear and the inserts run in
 * one transaction, so a failure cannot leave the task partially assigned.
 */
export async function replaceAssignees(
  taskId: string,
  userIds: string[],
): Promise<void> {
  await DbUtilsTransaction(async () => {
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_ASSIGNEES[DbUtilsGetType()], [
      taskId,
    ]);
    for (const userId of userIds) {
      await DbUtilsExecSQL(SQL_QUERIES.INSERT_ASSIGNEE[DbUtilsGetType()], [
        taskId,
        userId,
      ]);
    }
  });
}

// ==================== COMMENTS ====================

export async function addComment(
  taskId: string,
  comment: TaskComment,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_COMMENT[DbUtilsGetType()], [
    comment.id,
    taskId,
    comment.userId,
    comment.text,
    comment.dateCreated,
  ]);
}

export async function deleteComment(commentId: string): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_COMMENT[DbUtilsGetType()], [
    commentId,
  ]);
}

export async function getComment(
  commentId: string,
  taskId: string,
): Promise<TaskComment | null> {
  const rows = await DbUtilsQuerySQL(
    SQL_QUERIES.GET_COMMENT_BY_ID[DbUtilsGetType()],
    [commentId, taskId],
  );
  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    userId: rows[0].userId,
    userName: rows[0].userName as string | undefined,
    text: rows[0].text,
    dateCreated: rows[0].dateCreated,
    dateUpdated: rows[0].dateUpdated as string | undefined,
  };
}

export async function updateComment(
  commentId: string,
  text: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.UPDATE_COMMENT[DbUtilsGetType()], [
    text,
    new Date().toISOString(),
    commentId,
  ]);
}

// ==================== LABELS ====================

export async function addLabel(taskId: string, name: string): Promise<void> {
  const { v4: uuidv4 } = await import("uuid");
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_LABEL[DbUtilsGetType()], [
    uuidv4(),
    taskId,
    name,
  ]);
}

/** The task's label names, in storage order. */
export async function TaskLabelsGet(taskId: string): Promise<string[]> {
  const rows = await DbUtilsQuerySQL(
    SQL_QUERIES.GET_TASK_LABELS[DbUtilsGetType()],
    [taskId],
  );
  return rows.map((row) => row.name as string);
}

/**
 * Atomically adds and removes labels and returns the resulting full list.
 * Adds apply before removes, so a name listed in both ends up removed;
 * conflict-tolerant inserts and plain deletes make every operation
 * idempotent. `changed` is false when the statements touched no row, so a
 * repeated call is a no-op (no task touch, no activity entry).
 */
export async function MutateTaskLabels(
  taskId: string,
  add: string[],
  remove: string[],
): Promise<{ labels: string[]; changed: boolean }> {
  const { v4: uuidv4 } = await import("uuid");
  return DbUtilsTransaction(async () => {
    const removeSet = new Set(remove);
    let changes = 0;
    for (const name of add) {
      if (removeSet.has(name)) {
        continue;
      }
      changes += await DbUtilsExecSQL(SQL_QUERIES.INSERT_LABEL[DbUtilsGetType()], [
        uuidv4(),
        taskId,
        name,
      ]);
    }
    for (const name of remove) {
      changes += await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_LABEL[DbUtilsGetType()], [
        taskId,
        name,
      ]);
    }
    return { labels: await TaskLabelsGet(taskId), changed: changes > 0 };
  });
}

export async function clearLabels(taskId: string): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_LABELS[DbUtilsGetType()], [
    taskId,
  ]);
}

/**
 * Replaces the task labels atomically: the clear and the inserts run in one
 * transaction, so a failure cannot leave the task label-less.
 */
export async function replaceLabels(
  taskId: string,
  labels: string[],
): Promise<void> {
  const { v4: uuidv4 } = await import("uuid");
  await DbUtilsTransaction(async () => {
    await DbUtilsExecSQL(SQL_QUERIES.DELETE_TASK_LABELS[DbUtilsGetType()], [
      taskId,
    ]);
    for (const label of labels) {
      await DbUtilsExecSQL(SQL_QUERIES.INSERT_LABEL[DbUtilsGetType()], [
        uuidv4(),
        taskId,
        label,
      ]);
    }
  });
}

// ==================== DEPENDENCIES ====================

export async function addDependency(
  taskId: string,
  dependsOnTaskId: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_DEPENDENCY[DbUtilsGetType()], [
    taskId,
    dependsOnTaskId,
  ]);
}

/**
 * Replaces the task dependencies atomically: the clear and the inserts run
 * in one transaction, so a failure cannot leave the task half-linked.
 */
export async function replaceDependencies(
  taskId: string,
  dependsOnTaskIds: string[],
): Promise<void> {
  await DbUtilsTransaction(async () => {
    await DbUtilsExecSQL(
      SQL_QUERIES.DELETE_TASK_DEPENDENCIES[DbUtilsGetType()],
      [taskId],
    );
    for (const dependsOnTaskId of dependsOnTaskIds) {
      await DbUtilsExecSQL(SQL_QUERIES.INSERT_DEPENDENCY[DbUtilsGetType()], [
        taskId,
        dependsOnTaskId,
      ]);
    }
  });
}

// ==================== ATTACHMENTS ====================

export async function addTaskAttachment(
  taskId: string,
  fileName: string,
  filePath: string,
  id: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_ATTACHMENT[DbUtilsGetType()], [
    id,
    taskId,
    fileName,
    filePath,
    new Date().toISOString(),
  ]);
}

export async function deleteTaskAttachment(
  attachmentId: string,
): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_ATTACHMENT[DbUtilsGetType()], [
    attachmentId,
  ]);
}

export async function getTaskAttachment(attachmentId: string): Promise<{
  id: string;
  taskId: string;
  fileName: string;
  filePath: string;
  dateCreated: string;
} | null> {
  const rows = await DbUtilsQuerySQL(
    SQL_QUERIES.GET_ATTACHMENT_BY_ID[DbUtilsGetType()],
    [attachmentId],
  );
  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    taskId: rows[0].taskId,
    fileName: rows[0].fileName,
    filePath: rows[0].filePath,
    dateCreated: rows[0].dateCreated,
  };
}

// ==================== HELPERS ====================

/**
 * Hydrates a list of task rows with their children in a bounded number of
 * queries (one per child type, batched with IN (...)) instead of four
 * queries per task. When a field set is given, the child queries for
 * unrequested collections (comments, attachments, labels, assignees) are
 * skipped entirely — the caller only transports requested fields.
 */
async function enrichTasks(
  rows: Record<string, unknown>[],
  fields?: ReadonlySet<string>,
): Promise<Task[]> {
  const tasks = rows.map((row) => {
    const task = Task.fromJson(row);
    task.assignees = [];
    task.comments = [];
    task.attachments = [];
    task.labels = [];
    task.dependencies = [];
    return task;
  });
  if (tasks.length === 0) {
    return tasks;
  }
  const dbType = DbUtilsGetType();
  const ids = tasks.map((t) => t.id);
  const byId = new Map(tasks.map((t) => [t.id, t]));

  const [assigneeRows, commentRows, attachmentRows, labelRows, dependencyRows] =
    await Promise.all([
      !fields || fields.has("assignees")
        ? DbUtilsQuerySQLIn(
            SQL_QUERIES.GET_ASSIGNEES_BY_TASK_IDS[dbType],
            ids,
          )
        : Promise.resolve([]),
      !fields || fields.has("comments")
        ? DbUtilsQuerySQLIn(SQL_QUERIES.GET_COMMENTS_BY_TASK_IDS[dbType], ids)
        : Promise.resolve([]),
      !fields || fields.has("attachments")
        ? DbUtilsQuerySQLIn(
            SQL_QUERIES.GET_ATTACHMENTS_BY_TASK_IDS[dbType],
            ids,
          )
        : Promise.resolve([]),
      !fields || fields.has("labels")
        ? DbUtilsQuerySQLIn(SQL_QUERIES.GET_LABELS_BY_TASK_IDS[dbType], ids)
        : Promise.resolve([]),
      !fields || fields.has("dependencies")
        ? DbUtilsQuerySQLIn(
            SQL_QUERIES.GET_DEPENDENCIES_BY_TASK_IDS[dbType],
            ids,
          )
        : Promise.resolve([]),
    ]);

  for (const row of assigneeRows) {
    byId.get(row.taskId)?.assignees.push({
      userId: row.userId,
      userName: row.userName as string | undefined,
    });
  }
  for (const row of commentRows) {
    byId.get(row.taskId)?.comments.push({
      id: row.id,
      userId: row.userId,
      userName: row.userName as string | undefined,
      text: row.text,
      dateCreated: row.dateCreated,
      dateUpdated: row.dateUpdated as string | undefined,
    });
  }
  for (const row of attachmentRows) {
    byId.get(row.taskId)?.attachments.push({
      id: row.id,
      fileName: row.fileName,
      filePath: row.filePath,
      dateCreated: row.dateCreated,
    });
  }
  for (const row of labelRows) {
    byId.get(row.taskId)?.labels.push(row.name as string);
  }
  for (const row of dependencyRows) {
    const dependency: TaskDependency = { taskId: row.dependsOnTaskId };
    if (row.title !== undefined && row.title !== null) {
      dependency.title = row.title as string;
    }
    if (row.status !== undefined && row.status !== null) {
      dependency.status = row.status as string;
    }
    byId.get(row.taskId)?.dependencies.push(dependency);
  }
  return tasks;
}

async function getAttachments(
  taskIds: string[],
): Promise<{ filePath: string }[]> {
  const rows = await DbUtilsQuerySQLIn(
    SQL_QUERIES.GET_ATTACHMENTS_BY_TASK_IDS[DbUtilsGetType()],
    taskIds,
  );
  return rows.map((r) => ({ filePath: r.filePath }));
}

/** Minimal task references for dependency validation: id and projectId. */
export async function TasksDataListRefsByIds(
  ids: string[],
): Promise<{ id: string; projectId: string }[]> {
  const rows = await DbUtilsQuerySQLIn(
    SQL_QUERIES.GET_TASK_REFS_BY_IDS[DbUtilsGetType()],
    ids,
  );
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
  }));
}

// ==================== SQL ====================

const SQL_QUERIES = {
  GET_TASK: {
    postgres: 'SELECT * FROM tasks WHERE "id" = $1',
    sqlite: "SELECT * FROM tasks WHERE id = ?",
  },
  GET_TASK_REFS_BY_IDS: {
    postgres: 'SELECT "id", "projectId" FROM tasks WHERE "id" IN (:ids)',
    sqlite: "SELECT id, projectId FROM tasks WHERE id IN (:ids)",
  },
  INSERT_TASK: {
    postgres:
      'INSERT INTO tasks ("id", "projectId", "title", "description", "status", "priority", "dueDate", "checklist", "dateCreated", "dateUpdated") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    sqlite:
      "INSERT INTO tasks (id, projectId, title, description, status, priority, dueDate, checklist, dateCreated, dateUpdated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  },
  UPDATE_TASK: {
    postgres:
      'UPDATE tasks SET "title" = $1, "description" = $2, "status" = $3, "priority" = $4, "dueDate" = $5, "checklist" = $6, "dateUpdated" = $7, "projectId" = $8 WHERE "id" = $9',
    sqlite:
      "UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, dueDate = ?, checklist = ?, dateUpdated = ?, projectId = ? WHERE id = ?",
  },
  TOUCH_TASK: {
    postgres: 'UPDATE tasks SET "dateUpdated" = $1 WHERE "id" = $2',
    sqlite: "UPDATE tasks SET dateUpdated = ? WHERE id = ?",
  },
  DELETE_TASK: {
    postgres: 'DELETE FROM tasks WHERE "id" = $1',
    sqlite: "DELETE FROM tasks WHERE id = ?",
  },
  DELETE_TASK_LABELS: {
    postgres: 'DELETE FROM task_labels WHERE "taskId" = $1',
    sqlite: "DELETE FROM task_labels WHERE taskId = ?",
  },
  DELETE_TASK_ASSIGNEES: {
    postgres: 'DELETE FROM task_assignees WHERE "taskId" = $1',
    sqlite: "DELETE FROM task_assignees WHERE taskId = ?",
  },
  DELETE_TASK_COMMENTS: {
    postgres: 'DELETE FROM task_comments WHERE "taskId" = $1',
    sqlite: "DELETE FROM task_comments WHERE taskId = ?",
  },
  DELETE_TASK_ATTACHMENTS: {
    postgres: 'DELETE FROM task_attachments WHERE "taskId" = $1',
    sqlite: "DELETE FROM task_attachments WHERE taskId = ?",
  },
  INSERT_ASSIGNEE: {
    postgres: 'INSERT INTO task_assignees ("taskId", "userId") VALUES ($1, $2)',
    sqlite: "INSERT INTO task_assignees (taskId, userId) VALUES (?, ?)",
  },
  DELETE_ASSIGNEE: {
    postgres:
      'DELETE FROM task_assignees WHERE "taskId" = $1 AND "userId" = $2',
    sqlite: "DELETE FROM task_assignees WHERE taskId = ? AND userId = ?",
  },
  GET_ASSIGNEES_BY_TASK_IDS: {
    postgres:
      'SELECT ta."taskId", ta."userId", u."name" AS "userName" FROM task_assignees ta LEFT JOIN users u ON ta."userId" = u."id" WHERE ta."taskId" IN (:ids)',
    sqlite:
      "SELECT ta.taskId, ta.userId, u.name AS userName FROM task_assignees ta LEFT JOIN users u ON ta.userId = u.id WHERE ta.taskId IN (:ids)",
  },
  INSERT_COMMENT: {
    postgres:
      'INSERT INTO task_comments ("id", "taskId", "userId", "text", "dateCreated") VALUES ($1, $2, $3, $4, $5)',
    sqlite:
      "INSERT INTO task_comments (id, taskId, userId, text, dateCreated) VALUES (?, ?, ?, ?, ?)",
  },
  DELETE_COMMENT: {
    postgres: 'DELETE FROM task_comments WHERE "id" = $1',
    sqlite: "DELETE FROM task_comments WHERE id = ?",
  },
  GET_COMMENT_BY_ID: {
    postgres:
      'SELECT tc.*, u."name" AS "userName" FROM task_comments tc LEFT JOIN users u ON tc."userId" = u."id" WHERE tc."id" = $1 AND tc."taskId" = $2',
    sqlite:
      "SELECT tc.*, u.name AS userName FROM task_comments tc LEFT JOIN users u ON tc.userId = u.id WHERE tc.id = ? AND tc.taskId = ?",
  },
  UPDATE_COMMENT: {
    postgres:
      'UPDATE task_comments SET "text" = $1, "dateUpdated" = $2 WHERE "id" = $3',
    sqlite:
      "UPDATE task_comments SET text = ?, dateUpdated = ? WHERE id = ?",
  },
  GET_COMMENTS_BY_TASK_IDS: {
    postgres:
      'SELECT tc.*, u."name" AS "userName" FROM task_comments tc LEFT JOIN users u ON tc."userId" = u."id" WHERE tc."taskId" IN (:ids) ORDER BY tc."dateCreated"',
    sqlite:
      "SELECT tc.*, u.name AS userName FROM task_comments tc LEFT JOIN users u ON tc.userId = u.id WHERE tc.taskId IN (:ids) ORDER BY tc.dateCreated",
  },
  GET_ATTACHMENTS_BY_TASK_IDS: {
    postgres: 'SELECT * FROM task_attachments WHERE "taskId" IN (:ids)',
    sqlite: "SELECT * FROM task_attachments WHERE taskId IN (:ids)",
  },
  INSERT_ATTACHMENT: {
    postgres:
      'INSERT INTO task_attachments ("id", "taskId", "fileName", "filePath", "dateCreated") VALUES ($1, $2, $3, $4, $5)',
    sqlite:
      "INSERT INTO task_attachments (id, taskId, fileName, filePath, dateCreated) VALUES (?, ?, ?, ?, ?)",
  },
  DELETE_ATTACHMENT: {
    postgres: 'DELETE FROM task_attachments WHERE "id" = $1',
    sqlite: "DELETE FROM task_attachments WHERE id = ?",
  },
  GET_ATTACHMENT_BY_ID: {
    postgres: 'SELECT * FROM task_attachments WHERE "id" = $1',
    sqlite: "SELECT * FROM task_attachments WHERE id = ?",
  },
  INSERT_LABEL: {
    postgres:
      'INSERT INTO task_labels ("id", "taskId", "name") VALUES ($1, $2, $3) ON CONFLICT ("taskId", "name") DO NOTHING',
    sqlite:
      "INSERT INTO task_labels (id, taskId, name) VALUES (?, ?, ?) ON CONFLICT (taskId, name) DO NOTHING",
  },
  DELETE_TASK_LABEL: {
    postgres: 'DELETE FROM task_labels WHERE "taskId" = $1 AND "name" = $2',
    sqlite: "DELETE FROM task_labels WHERE taskId = ? AND name = ?",
  },
  GET_TASK_LABELS: {
    postgres: 'SELECT name FROM task_labels WHERE "taskId" = $1',
    sqlite: "SELECT name FROM task_labels WHERE taskId = ?",
  },
  GET_LABELS_BY_TASK_IDS: {
    postgres: 'SELECT * FROM task_labels WHERE "taskId" IN (:ids)',
    sqlite: "SELECT * FROM task_labels WHERE taskId IN (:ids)",
  },
  INSERT_DEPENDENCY: {
    postgres:
      'INSERT INTO task_dependencies ("taskId", "dependsOnTaskId") VALUES ($1, $2)',
    sqlite: "INSERT INTO task_dependencies (taskId, dependsOnTaskId) VALUES (?, ?)",
  },
  DELETE_TASK_DEPENDENCIES: {
    postgres: 'DELETE FROM task_dependencies WHERE "taskId" = $1',
    sqlite: "DELETE FROM task_dependencies WHERE taskId = ?",
  },
  DELETE_TASK_DEPENDENCIES_REVERSE: {
    postgres: 'DELETE FROM task_dependencies WHERE "dependsOnTaskId" = $1',
    sqlite: "DELETE FROM task_dependencies WHERE dependsOnTaskId = ?",
  },
  GET_DEPENDENCIES_BY_TASK_IDS: {
    postgres:
      'SELECT td."taskId", td."dependsOnTaskId", t."title", t."status" FROM task_dependencies td LEFT JOIN tasks t ON td."dependsOnTaskId" = t."id" WHERE td."taskId" IN (:ids) ORDER BY t."dateCreated"',
    sqlite:
      "SELECT td.taskId, td.dependsOnTaskId, t.title, t.status FROM task_dependencies td LEFT JOIN tasks t ON td.dependsOnTaskId = t.id WHERE td.taskId IN (:ids) ORDER BY t.dateCreated",
  },
};
