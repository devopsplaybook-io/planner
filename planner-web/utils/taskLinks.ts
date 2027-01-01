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

const SKIPPED_TAGS = new Set(["A", "CODE", "PRE", "SCRIPT", "STYLE"]);

function shouldSkip(node: Node): boolean {
  let current: Node | null = node.parentNode;
  while (current) {
    if (current.nodeType === 1) {
      const tag = (current as Element).tagName.toUpperCase();
      if (SKIPPED_TAGS.has(tag)) return true;
    }
    current = current.parentNode;
  }
  return false;
}

/**
 * Replaces every task id found in sanitized HTML with a link to that task.
 * Works on the parsed DOM instead of regex-mutating the HTML string: only
 * text nodes outside anchors/code blocks are touched, attributes are never
 * rewritten, and the task title is set through textContent so it is escaped
 * exactly once (no `$` replacement patterns, no double-escaping).
 */
export function injectTaskLinks(
  html: string,
  tasks: readonly LinkableTask[] | null | undefined,
): string {
  if (!html || !tasks?.length) return html;
  if (typeof document === "undefined") return html;

  const byId = new Map<string, LinkableTask>();
  for (const task of tasks) {
    if (task?.id && !byId.has(task.id)) byId.set(task.id, task);
  }
  if (byId.size === 0) return html;

  const sortedIds = [...byId.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    sortedIds.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
    "g",
  );

  const template = document.createElement("template");
  template.innerHTML = html;

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    if (text.data.trim() && !shouldSkip(text)) {
      textNodes.push(text);
    }
    node = walker.nextNode();
  }

  for (const text of textNodes) {
    const value = text.data;
    pattern.lastIndex = 0;
    if (!pattern.test(value)) continue;
    pattern.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    let lastIndex = 0;
    let match = pattern.exec(value);
    while (match) {
      const task = byId.get(match[0]);
      if (!task) {
        match = pattern.exec(value);
        continue;
      }
      if (match.index > lastIndex) {
        fragment.appendChild(
          document.createTextNode(value.slice(lastIndex, match.index)),
        );
      }
      const link = document.createElement("a");
      link.setAttribute("href", `/tasks/${encodeURIComponent(task.id)}`);
      link.className = "task-badge";
      link.textContent = task.title;
      fragment.appendChild(link);
      lastIndex = match.index + match[0].length;
      match = pattern.exec(value);
    }
    if (lastIndex < value.length) {
      fragment.appendChild(document.createTextNode(value.slice(lastIndex)));
    }
    text.parentNode?.replaceChild(fragment, text);
  }

  return template.innerHTML;
}
