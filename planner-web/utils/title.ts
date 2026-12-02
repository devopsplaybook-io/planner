/** Suffix the web app appends to a task title when cancelling it. */
export const CANCEL_TASK_SUFFIX = " [cancelled]";

/**
 * Builds the title of a cancelled task: the base title with the cancelled
 * suffix appended, truncated so the result never exceeds `maxLength` (the
 * server caps task titles at 200). An already-cancelled title that fits is
 * returned unchanged, so cancelling twice stays idempotent.
 */
export function buildCancelledTitle(title: string, maxLength = 200): string {
  const base = title ?? "";
  if (base.endsWith(CANCEL_TASK_SUFFIX) && base.length <= maxLength) {
    return base;
  }
  const stripped = base.endsWith(CANCEL_TASK_SUFFIX)
    ? base.slice(0, -CANCEL_TASK_SUFFIX.length)
    : base;
  const maxBase = Math.max(0, maxLength - CANCEL_TASK_SUFFIX.length);
  return stripped.slice(0, maxBase) + CANCEL_TASK_SUFFIX;
}
