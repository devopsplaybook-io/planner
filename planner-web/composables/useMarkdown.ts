import { marked } from "marked";
import DOMPurify from "dompurify";
import { injectTaskLinks, type LinkableTask } from "../utils/taskLinks";

// Configure marked for safe, sane defaults
marked.setOptions({
  breaks: true,
  gfm: true,
});

// User-generated markdown is rendered through v-html, so the sanitizer
// allow-list is the security boundary: no scripts, event handlers or
// javascript:/data: URLs survive. `input` + type/checked/disabled keep
// GFM task-list checkboxes rendering.
const ALLOWED_TAGS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "strong",
  "em",
  "del",
  "s",
  "a",
  "img",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "input",
];

const ALLOWED_ATTR = [
  "href",
  "src",
  "alt",
  "title",
  "class",
  "start",
  "align",
  "type",
  "checked",
  "disabled",
  "target",
  "rel",
];

// Links allow http/https/mailto plus site-relative URLs; images are narrowed
// further by the same-origin hook below.
const ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i;

// Image origin policy (L2): user markdown may embed <img> tags. An external
// image loads when the content is viewed and leaks the viewer's IP/User-Agent
// (tracking pixel) and can mix third-party content into the app. Only
// same-origin image sources are kept: site-relative paths (including the
// same-origin attachment endpoints such as /tasks/:id/attachments/:id) and
// absolute URLs whose origin is the app origin. Protocol-relative URLs
// (//host/...) are rejected. External *links* are unaffected: a link is not
// fetched until clicked and opens in a new tab with rel=noopener noreferrer.
function isSameOriginUrl(src: string | null): boolean {
  if (!src) return false;
  if (src.startsWith("//")) return false;
  const base = globalThis.location?.href;
  if (!base) return false;
  try {
    return new URL(src, base).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

DOMPurify.addHook("uponSanitizeElement", (node, data) => {
  if (data.tagName !== "img") return;
  const src = (node as Element).getAttribute("src");
  if (!isSameOriginUrl(src)) (node as Element).remove();
});

// Every rendered markdown link opens in a new tab (T2): the hook runs
// inside the sanitize pass, so target/rel also end up on kept anchors. Task
// badges are internal app links: they stay in the same tab.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    if ((node as Element).classList?.contains("task-badge")) return;
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
  });
}

/**
 * Render markdown text to sanitized HTML. Returns empty string for falsy input.
 */
export function renderMarkdown(text: string | null | undefined): string {
  if (!text) return "";
  const html = marked.parse(text) as string;
  return sanitizeHtml(html);
}

/**
 * Render markdown text with task ids linked to their task, then sanitize the
 * result. The sanitizer runs after the DOM-based link injection so the output
 * is sanitized HTML no matter what.
 */
export function renderMarkdownWithTaskLinks(
  text: string | null | undefined,
  tasks: readonly LinkableTask[] | null | undefined,
): string {
  const html = renderMarkdown(text);
  if (!html || !tasks?.length) return html;
  return sanitizeHtml(injectTaskLinks(html, tasks));
}
