export interface ShortcutEventLike {
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
}

/** Only an unmodified Ctrl/Cmd+K toggles the command palette. */
export function isCommandPaletteShortcut(event: ShortcutEventLike): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  return String(event.key || "").toLowerCase() === "k";
}
