/**
 * Pure grouping helpers so Kanban and calendar views build their task buckets
 * once per task-list change instead of scanning O(tasks) per column or per
 * day cell on every render.
 */

export interface TaskLike {
  id?: string;
  status: string;
  dueDate?: string | null;
  dateUpdated?: string | null;
  dateCreated?: string | null;
}

/**
 * Groups tasks by status in a single pass. Each bucket is sorted by most
 * recently updated/created first (same comparator the Kanban board used).
 */
export function groupTasksByStatus<T extends TaskLike>(
  tasks: T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    const bucket = groups.get(task.status);
    if (bucket) {
      bucket.push(task);
    } else {
      groups.set(task.status, [task]);
    }
  }
  for (const bucket of groups.values()) {
    bucket.sort(
      (a, b) =>
        new Date(b.dateUpdated || b.dateCreated || 0).getTime() -
        new Date(a.dateUpdated || a.dateCreated || 0).getTime(),
    );
  }
  return groups;
}

/**
 * Groups tasks by due date (local "YYYY-MM-DD" prefix of `dueDate`) in a
 * single pass, preserving the incoming task order within each day. Tasks
 * without a due date are omitted.
 */
export function groupTasksByDate<T extends TaskLike>(
  tasks: T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    if (!task.dueDate) continue;
    const key = task.dueDate.slice(0, 10);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(task);
    } else {
      groups.set(key, [task]);
    }
  }
  return groups;
}
