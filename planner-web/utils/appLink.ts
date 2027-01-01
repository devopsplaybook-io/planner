/**
 * Validates an in-app navigation target (push notification, toast link):
 * only same-origin site-relative paths are allowed. Schemes, protocol-relative
 * URLs, backslashes and control characters are rejected. Returns the
 * normalized path, or null when the value is unsafe.
 */
export function sanitizeAppPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  // Backslashes are normalized to slashes by browsers and control chars can
  // hide a scheme; reject both before resolving.
  for (const char of path) {
    const code = char.charCodeAt(0);
    if (char === "\\" || code < 0x20 || code === 0x7f) return null;
  }
  const base = globalThis.location?.href || "http://localhost/";
  try {
    const url = new URL(path, base);
    if (url.origin !== new URL(base).origin) return null;
    const normalized = `${url.pathname}${url.search}${url.hash}`;
    if (!normalized.startsWith("/") || normalized.startsWith("//")) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}
