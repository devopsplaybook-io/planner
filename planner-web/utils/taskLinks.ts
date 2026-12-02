export interface LinkableTask {
  id: string;
  title: string;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Replaces every task id found in sanitized HTML with a link to that task.
 * Uses a replacer function: String.replace expands `$&`, `$'`, `` $` `` and
 * `$$` inside a string replacement, which corrupts the HTML when a task
 * title contains `$` (the title is HTML-escaped but not $-escaped).
 */
export function injectTaskLinks(
  html: string,
  tasks: readonly LinkableTask[] | null | undefined,
): string {
  if (!html || !tasks?.length) return html;
  let result = html;
  for (const task of tasks) {
    const escapedId = task.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escapedId, "g");
    result = result.replace(
      regex,
      () =>
        `<a href="/tasks/${escapeHtml(task.id)}" class="task-badge">${escapeHtml(task.title)}</a>`,
    );
  }
  return result;
}
