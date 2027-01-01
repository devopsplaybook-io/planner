/**
 * localStorage-backed comment drafts. All keys share the "planner." prefix;
 * add and edit drafts live in distinct namespaces so they never collide:
 *
 *   planner.commentDraft.task.<taskId>
 *   planner.commentDraft.task.<taskId>.edit.<commentId>
 *   planner.commentDraft.note.<noteId>
 *   planner.commentDraft.note.<noteId>.edit.<commentId>
 *
 * Writes are immediate (non-debounced) so a crash or reload loses nothing.
 * Every access is guarded: private browsing or a full storage degrades to
 * "no draft" instead of throwing.
 */
import { BrowserStorage } from "@devopsplaybook.io/common-web/services/BrowserStorage";

export function loadCommentDraft(key: string | null | undefined): string {
  if (!key) return "";
  return BrowserStorage.get(key) || "";
}

export function saveCommentDraft(
  key: string | null | undefined,
  text: string,
): void {
  if (!key) return;
  if (text) {
    BrowserStorage.set(key, text);
  } else {
    BrowserStorage.remove(key);
  }
}

export function clearCommentDraft(key: string | null | undefined): void {
  saveCommentDraft(key, "");
}
