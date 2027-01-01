import { ChecklistItem, TASK_TRANSPORT_FIELDS } from "../model/Task";

/** Page size used when the caller does not send an explicit limit. */
export const TASKS_DEFAULT_LIMIT = 1000;

/** Hard cap on every list endpoint, so a client cannot request the whole table. */
export const MAX_LIST_LIMIT = 1000;

/** Hard cap on the number of ids accepted in a projectIds IN filter. */
export const MAX_IN_FILTER_ITEMS = 200;

/** Hard cap on the number of labels accepted in a labels IN filter. */
export const MAX_LABEL_FILTER_ITEMS = 50;

/** Longest accepted comment text. */
export const MAX_COMMENT_LENGTH = 10000;

/**
 * Validates the optional limit query param. Returns the default page size
 * when absent and throws when the value is not an integer between 1 and
 * MAX_LIST_LIMIT. Pure so it can be unit-tested without the route layer.
 */
export function parseLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return TASKS_DEFAULT_LIMIT;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error("Invalid: limit (must be a positive integer)");
  }
  if (n > MAX_LIST_LIMIT) {
    throw new Error(
      `Invalid: limit (must be an integer between 1 and ${MAX_LIST_LIMIT})`,
    );
  }
  return n;
}

/**
 * Validates the optional offset query param. Returns 0 when absent and
 * throws when the value is not a non-negative integer.
 */
export function parseOffset(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return 0;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error("Invalid: offset (must be a non-negative integer)");
  }
  return n;
}

/**
 * Validates the optional comma-separated projectIds query param (the
 * expanded subtree of a selected project). Returns undefined when
 * absent/empty and otherwise the trimmed, non-empty, de-duplicated id list.
 * Pure so it can be unit-tested without the route layer.
 */
export function parseProjectIds(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const ids: string[] = [];
  for (const part of value.split(",")) {
    const id = part.trim();
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  if (ids.length > MAX_IN_FILTER_ITEMS) {
    throw new Error(
      `Invalid: projectIds (must contain at most ${MAX_IN_FILTER_ITEMS} values)`,
    );
  }
  return ids.length > 0 ? ids : undefined;
}

/**
 * Validates the optional comma-separated fields query param (sparse
 * fieldsets). Returns undefined (full shape) when absent/empty, "*",
 * non-string, or when no known field name remains — unknown names are
 * ignored silently. Pure so it can be unit-tested without the route layer.
 */
export function parseFields(value: unknown): Set<string> | undefined {
  if (typeof value !== "string" || value.trim() === "" || value.trim() === "*") {
    return undefined;
  }
  const requested = new Set<string>();
  for (const part of value.split(",")) {
    const field = part.trim();
    if ((TASK_TRANSPORT_FIELDS as readonly string[]).includes(field)) {
      requested.add(field);
    }
  }
  return requested.size > 0 ? requested : undefined;
}

/**
 * Validates the optional assigneeUserId query param. Returns undefined
 * when absent/empty and the trimmed id otherwise. Pure so it can be
 * unit-tested without the route layer.
 */
export function parseAssigneeUserId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  return value.trim();
}

/**
 * Validates the optional comma-separated labels query param. Returns
 * undefined when absent/empty and otherwise the trimmed, non-empty,
 * de-duplicated label names. Pure so it can be unit-tested without the
 * route layer.
 */
export function parseLabels(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const labels: string[] = [];
  for (const part of value.split(",")) {
    const label = part.trim();
    if (label && !labels.includes(label)) {
      labels.push(label);
    }
  }
  if (labels.length > MAX_LABEL_FILTER_ITEMS) {
    throw new Error(
      `Invalid: labels (must contain at most ${MAX_LABEL_FILTER_ITEMS} values)`,
    );
  }
  return labels.length > 0 ? labels : undefined;
}

/** Longest accepted label name, after trimming. */
export const MAX_LABEL_LENGTH = 100;

/**
 * Validates and normalizes a label list payload: an array of strings, each
 * trimmed, non-empty and at most MAX_LABEL_LENGTH characters, de-duplicated
 * preserving the first occurrence. Label names are case-sensitive: the
 * stored case is preserved and "Agent:" differs from "agent:". Throws an
 * Error with the API's "Invalid: ..." message shape when the payload does
 * not satisfy the contract. Pure so it can be unit-tested.
 */
export function validateLabelList(value: unknown, field = "labels"): string[] {
  if (
    !Array.isArray(value) ||
    value.some((label) => typeof label !== "string")
  ) {
    throw new Error(`Invalid: ${field} (must be an array of strings)`);
  }
  const labels: string[] = [];
  for (const raw of value as string[]) {
    const label = raw.trim();
    if (!label) {
      throw new Error(`Invalid: ${field} (label names must be non-empty)`);
    }
    if (label.length > MAX_LABEL_LENGTH) {
      throw new Error(
        `Invalid: ${field} (label names must be at most ${MAX_LABEL_LENGTH} characters)`,
      );
    }
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels;
}

/** Longest accepted task title. */
export const MAX_TASK_TITLE_LENGTH = 200;
/** Longest accepted task description (larger than the dictation action text
 * because dictation convert can store multi-page transcripts). */
export const MAX_TASK_DESCRIPTION_LENGTH = 50000;
/** Hard cap on the number of checklist items per task. */
export const MAX_TASK_CHECKLIST_ITEMS = 25;
/** Longest accepted checklist item text. */
export const MAX_TASK_CHECKLIST_ITEM_LENGTH = 200;
/** The priorities the web board, calendar and sorting know about. */
export const TASK_PRIORITIES = ["high", "medium", "low"] as const;

/**
 * Validates a task title: a non-empty string of at most
 * MAX_TASK_TITLE_LENGTH characters. Throws an Error with the API's
 * "Invalid: ..." message shape otherwise. Pure so it can be unit-tested.
 */
export function validateTaskTitle(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("Invalid: title (must be a non-empty string)");
  }
  if (value.length > MAX_TASK_TITLE_LENGTH) {
    throw new Error(
      `Invalid: title (must be at most ${MAX_TASK_TITLE_LENGTH} characters)`,
    );
  }
  return value;
}

/**
 * Validates a task description: null/undefined become "" (matching the
 * stored default), otherwise a string of at most MAX_TASK_DESCRIPTION_LENGTH
 * characters. Throws an Error with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskDescription(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new Error("Invalid: description (must be a string)");
  }
  if (value.length > MAX_TASK_DESCRIPTION_LENGTH) {
    throw new Error(
      `Invalid: description (must be at most ${MAX_TASK_DESCRIPTION_LENGTH} characters)`,
    );
  }
  return value;
}

/**
 * Validates a task priority: absent/empty leaves it unchanged (returns
 * undefined), otherwise it must be one of TASK_PRIORITIES. Throws an Error
 * with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskPriority(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!TASK_PRIORITIES.includes(value as (typeof TASK_PRIORITIES)[number])) {
    throw new Error(
      `Invalid: priority (must be one of: ${TASK_PRIORITIES.join(", ")})`,
    );
  }
  return value as string;
}

/**
 * Validates a task due date: absent/empty clears it (returns undefined),
 * otherwise it must be a strict calendar date YYYY-MM-DD (rejects overflow
 * such as 2026-02-31). Throws an Error with the API's "Invalid: ..." shape
 * otherwise, so a non-ISO date cannot pollute sort/filter semantics.
 */
export function validateTaskDueDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Invalid: dueDate (must be an ISO date, YYYY-MM-DD)");
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Invalid: dueDate (must be an ISO date, YYYY-MM-DD)");
  }
  return value;
}

/**
 * Validates and normalizes a task checklist payload: an array of at most
 * MAX_TASK_CHECKLIST_ITEMS items, each a {text, done} object whose text is a
 * non-empty string of at most MAX_TASK_CHECKLIST_ITEM_LENGTH characters (after
 * trimming) and whose done flag is a boolean. Extra keys are dropped. Throws
 * an Error with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid: checklist (must be an array)");
  }
  if (value.length > MAX_TASK_CHECKLIST_ITEMS) {
    throw new Error(
      `Invalid: checklist (must have at most ${MAX_TASK_CHECKLIST_ITEMS} items)`,
    );
  }
  return value.map((raw) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error("Invalid: checklist (each item must be an object)");
    }
    const item = raw as { text?: unknown; done?: unknown };
    if (typeof item.text !== "string") {
      throw new Error("Invalid: checklist (item text must be a string)");
    }
    const text = item.text.trim();
    if (!text) {
      throw new Error("Invalid: checklist (item text must be non-empty)");
    }
    if (text.length > MAX_TASK_CHECKLIST_ITEM_LENGTH) {
      throw new Error(
        `Invalid: checklist (item text must be at most ${MAX_TASK_CHECKLIST_ITEM_LENGTH} characters)`,
      );
    }
    if (typeof item.done !== "boolean") {
      throw new Error("Invalid: checklist (item done must be a boolean)");
    }
    return { text, done: item.done };
  });
}

/** Note titles share the task title limits and messages. */
export const validateNoteTitle = validateTaskTitle;
/** Note descriptions share the task description limits and messages. */
export const validateNoteDescription = validateTaskDescription;

/**
 * Validates a comment body: a non-empty string of at most MAX_COMMENT_LENGTH
 * characters, returned unchanged. Missing/non-string/empty values report
 * "Missing: text" like the API always did. Throws an Error with the API's
 * "Missing: ..." / "Invalid: ..." message shape otherwise.
 */
export function validateCommentText(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("Missing: text");
  }
  if (value.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Invalid: text (must be at most ${MAX_COMMENT_LENGTH} characters)`,
    );
  }
  return value;
}
