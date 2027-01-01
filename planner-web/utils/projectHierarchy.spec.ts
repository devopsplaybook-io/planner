import { describe, expect, it } from "vitest";
import {
  buildProjectTree,
  cascadeRenameName,
  displayName,
  isDescendantName,
  isNameTakenIn,
  leafName,
  normalizeName,
  parentPath,
  pathSegments,
} from "./projectHierarchy";

describe("projectHierarchy helpers", () => {
  it("splits, normalizes and displays path segments", () => {
    expect(pathSegments(" Home / Parents / School ")).toEqual([
      "Home",
      "Parents",
      "School",
    ]);
    expect(pathSegments("Home// /Parents")).toEqual(["Home", "Parents"]);
    expect(pathSegments("")).toEqual([]);
    expect(normalizeName(" Home / Parents ")).toBe("Home/Parents");
    expect(displayName("Home/Parents")).toBe("Home / Parents");
    expect(leafName("Home/Parents")).toBe("Parents");
    expect(leafName("")).toBe("");
    expect(parentPath("Home/Parents/School")).toBe("Home/Parents");
    expect(parentPath("Home")).toBe("");
    expect(isDescendantName("Home/Parents", "Home")).toBe(true);
    expect(isDescendantName("Homework", "Home")).toBe(false);
    expect(isDescendantName("Home", "")).toBe(false);
  });

  it("builds a tree including orphan detection and depth", () => {
    const tree = buildProjectTree([
      { id: "p1", name: "Home", archived: false },
      { id: "p2", name: "Home/Parents", archived: false },
      { id: "p3", name: "Orphan/Child", archived: false },
      { id: "p4", name: "Work", archived: true },
    ]);
    expect(tree.map((node) => node.project.id)).toEqual(["p1", "p3", "p4"]);
    expect(tree[0]!.children.map((node) => node.project.id)).toEqual(["p2"]);
    expect(tree[0]!.children[0]!.depth).toBe(1);
    expect(tree[1]!.orphan).toBe(true);
    expect(tree[1]!.depth).toBe(0);
    expect(tree[2]!.orphan).toBe(false);
  });

  it("detects duplicate names case-insensitively and excludes one id", () => {
    const projects = [
      { id: "p1", name: "Home", archived: false },
      { id: "p2", name: "Home/Parents", archived: false },
    ];
    expect(isNameTakenIn(projects, " home ")).toBe(true);
    expect(isNameTakenIn(projects, "Home", "p1")).toBe(false);
    expect(isNameTakenIn(projects, "Work")).toBe(false);
    expect(isNameTakenIn(projects, "   ")).toBe(false);
  });

  it("rewrites descendant names during a cascading rename", () => {
    expect(cascadeRenameName("Home", "House", "Home/Parents")).toBe(
      "House/Parents",
    );
    expect(cascadeRenameName("Home", "House", "Home/Parents/School")).toBe(
      "House/Parents/School",
    );
  });
});
