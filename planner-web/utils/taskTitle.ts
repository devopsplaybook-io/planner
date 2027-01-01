export const MAX_TASK_TITLE_LENGTH = 200;

export const TASK_TITLE_REQUIRED_ERROR = "Title is required";
export const TASK_TITLE_TOO_LONG_ERROR =
  "Title must be at most 200 characters";

export interface TaskTitleValidation {
  value: string;
  error: string | null;
}

/**
 * Validates and trims a task title following the server rules: a non-empty
 * string of at most 200 characters after trimming.
 */
export function validateTaskTitle(value: unknown): TaskTitleValidation {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) {
    return { value: trimmed, error: TASK_TITLE_REQUIRED_ERROR };
  }
  if (trimmed.length > MAX_TASK_TITLE_LENGTH) {
    return { value: trimmed, error: TASK_TITLE_TOO_LONG_ERROR };
  }
  return { value: trimmed, error: null };
}
