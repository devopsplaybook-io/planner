// Server-side mirror of planner-web/utils/projectHierarchy.ts: the project
// hierarchy lives in the project name using "/" as the separator (e.g.
// "Home/Parents"), with no parent reference stored on a project. Pure so the
// routes and the web client share the same rules.

export interface HierarchyProject {
  id: string;
  name: string;
  archived?: boolean;
}

/** Splits a stored project name into its path segments. */
export function pathSegments(name: string): string[] {
  return (name || "")
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

/** Storage-canonical name: trimmed segments, empty ones dropped, rejoined. */
export function normalizeName(name: string): string {
  return pathSegments(name).join("/");
}

/** Alias used by the routes for readability. */
export const normalizeProjectName = normalizeName;

/** Display form: segments joined with " / ". */
export function displayName(name: string): string {
  return pathSegments(name).join(" / ");
}

/** Last segment — the label shown for a node inside a tree. */
export function leafName(name: string): string {
  const segments = pathSegments(name);
  return segments[segments.length - 1] ?? "";
}

/** The path of the parent project, or "" for a root. */
export function parentPath(name: string): string {
  const segments = pathSegments(name);
  return segments.slice(0, -1).join("/");
}

/** True path-prefix match: "Homework" is not a descendant of "Home". */
export function isDescendantName(name: string, ancestorName: string): boolean {
  if (!ancestorName) {
    return false;
  }
  return name.startsWith(ancestorName + "/");
}

/**
 * Whether a normalized project name is already used by another project
 * (case-insensitive). Project mutations are admin-only, so validating at the
 * admin surfaces covers every rename/create.
 */
export function isNameTakenIn(
  projects: HierarchyProject[],
  name: string,
  excludeId?: string,
): boolean {
  const normalized = normalizeName(name).toLowerCase();
  if (!normalized) {
    return false;
  }
  return projects.some(
    (p) =>
      p.id !== excludeId &&
      normalizeName(p.name).toLowerCase() === normalized,
  );
}

/**
 * Rewrites a descendant name for a rename cascade: keeps everything after
 * the old parent path and grafts it onto the new one.
 */
export function cascadeRenameName(
  oldParentName: string,
  newParentName: string,
  descendantName: string,
): string {
  const oldBase = normalizeName(oldParentName);
  const newBase = normalizeName(newParentName);
  const suffix = normalizeName(descendantName).slice(oldBase.length);
  return newBase + suffix;
}
