import {
  cascadeRenameName,
  displayName,
  isDescendantName,
  isNameTakenIn,
  leafName,
  normalizeName,
  normalizeProjectName,
  parentPath,
  pathSegments,
} from "./ProjectHierarchy";

describe("ProjectHierarchy", () => {
  it("splits paths on '/' and trims segments, dropping empties", () => {
    expect(pathSegments(" Home / Parents ")).toEqual(["Home", "Parents"]);
    expect(pathSegments("Home//Parents/")).toEqual(["Home", "Parents"]);
    expect(pathSegments("")).toEqual([]);
    expect(pathSegments(" / ")).toEqual([]);
  });

  it("normalizes names to trimmed segments joined with '/'", () => {
    expect(normalizeName("  Home / Parents ")).toBe("Home/Parents");
    expect(normalizeName(" / ")).toBe("");
    expect(normalizeProjectName("Home/ Parents")).toBe("Home/Parents");
  });

  it("formats display names with spaced separators", () => {
    expect(displayName("Home/Parents")).toBe("Home / Parents");
    expect(displayName("Home")).toBe("Home");
  });

  it("returns the last segment as leaf name and the rest as parent path", () => {
    expect(leafName("Home/Parents/Kids")).toBe("Kids");
    expect(leafName("Home")).toBe("Home");
    expect(leafName("")).toBe("");
    expect(parentPath("Home/Parents")).toBe("Home");
    expect(parentPath("Home")).toBe("");
  });

  it("matches descendants by true path prefix only", () => {
    expect(isDescendantName("Home/Parents", "Home")).toBe(true);
    expect(isDescendantName("Home/Parents/Kids", "Home/Parents")).toBe(true);
    expect(isDescendantName("Homework", "Home")).toBe(false);
    expect(isDescendantName("Home", "Home")).toBe(false);
    expect(isDescendantName("Home/Parents", "")).toBe(false);
  });

  it("detects names taken case-insensitively, excluding the edited project", () => {
    const projects = [{ id: "p1", name: "Home/Parents" }];
    expect(isNameTakenIn(projects, "home/parents")).toBe(true);
    expect(isNameTakenIn(projects, " Home / Parents ")).toBe(true);
    expect(isNameTakenIn(projects, "home/parents", "p1")).toBe(false);
    expect(isNameTakenIn(projects, "Home")).toBe(false);
    expect(isNameTakenIn(projects, " / ")).toBe(false);
  });

  it("rewrites descendants onto the new parent preserving the suffix", () => {
    expect(cascadeRenameName("Home", "Family", "Home/Parents/Kids")).toBe(
      "Family/Parents/Kids",
    );
    expect(cascadeRenameName("Home", "Family", "Home/Parents")).toBe(
      "Family/Parents",
    );
  });
});
