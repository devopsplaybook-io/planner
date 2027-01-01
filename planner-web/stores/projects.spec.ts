// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import {
  permissionLabel,
  projectPermissionFor,
  useProjectsStore,
  type Project,
} from "./projects";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockApiGet = api.get as unknown as ReturnType<typeof vi.fn>;
const mockApiPost = api.post as unknown as ReturnType<typeof vi.fn>;
const mockApiPut = api.put as unknown as ReturnType<typeof vi.fn>;
const mockApiDelete = api.delete as unknown as ReturnType<typeof vi.fn>;

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Home",
    description: "",
    isDefault: false,
    archived: false,
    visibility: "public",
    userAccess: [],
    statuses: ["To Do", "Done"],
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("project permission helpers", () => {
  it("maps permission labels with an All fallback", () => {
    expect(permissionLabel("all")).toBe("All");
    expect(permissionLabel("update")).toBe("Update tasks");
    expect(permissionLabel("comment")).toBe("Comment");
    expect(permissionLabel("view")).toBe("View");
    expect(permissionLabel("unknown")).toBe("All");
  });

  it("resolves effective permissions for admins and restricted projects", () => {
    expect(projectPermissionFor(null, "u1", true)).toBe("all");
    expect(projectPermissionFor(project(), "u1", false)).toBe("all");
    expect(
      projectPermissionFor(
        project({
          visibility: "restricted",
          userAccess: [{ userId: "u1", permission: "view" }],
        }),
        "u1",
        false,
      ),
    ).toBe("view");
    expect(
      projectPermissionFor(
        project({ visibility: "restricted" }),
        "u1",
        false,
      ),
    ).toBe("all");
  });
});

describe("projects store", () => {
  it("computes default, active, subtree and descendant getters", () => {
    const store = useProjectsStore();
    store.projects = [
      project({ id: "p1", name: "Home", isDefault: true }),
      project({ id: "p2", name: "Home/Parents", archived: true }),
      project({ id: "p3", name: "Home/Parents/School" }),
      project({ id: "p4", name: "Homework" }),
    ];
    expect(store.defaultProject?.id).toBe("p1");
    expect(store.activeProjects.map((p) => p.id)).toEqual(["p1", "p3", "p4"]);
    expect(store.subtreeProjectIds("p1")).toEqual(["p1", "p2", "p3"]);
    expect(store.subtreeProjectIds("missing")).toEqual(["missing"]);
    expect(store.subtreeProjectIds("")).toEqual([]);
    expect(store.descendantsOf("p1").map((p) => p.id)).toEqual(["p2", "p3"]);
    expect(store.descendantsOf("missing")).toEqual([]);
    expect(store.isNameTaken("home/parents")).toBe(true);
    expect(store.isNameTaken("Home", "p1")).toBe(false);
  });

  it("persists the selected project filter", () => {
    const store = useProjectsStore();
    store.setProjectFilter("p2");
    expect(store.selectedProjectFilter).toBe("p2");
    expect(localStorage.getItem("projectId")).toBe("p2");
  });

  it("fetches, creates, updates and removes projects", async () => {
    const store = useProjectsStore();
    mockApiGet.mockResolvedValue({ data: [project()] });
    await store.fetchAll();
    expect(mockApiGet).toHaveBeenCalledWith("/projects");
    expect(store.projects).toHaveLength(1);

    mockApiGet.mockResolvedValue({ data: project({ id: "p2", name: "Work" }) });
    await store.fetchById("p2");
    expect(mockApiGet).toHaveBeenLastCalledWith("/projects/p2");
    expect(store.currentProject?.name).toBe("Work");

    mockApiPost.mockResolvedValue({ data: project({ id: "p3", name: "New" }) });
    const created = await store.create("New", "desc", ["To Do"], "restricted", [
      { userId: "u1", permission: "view" },
    ]);
    expect(mockApiPost).toHaveBeenCalledWith("/projects", {
      name: "New",
      description: "desc",
      statuses: ["To Do"],
      visibility: "restricted",
      userAccess: [{ userId: "u1", permission: "view" }],
    });
    expect(created.id).toBe("p3");
    expect(store.projects.map((p) => p.id)).toContain("p3");

    mockApiPut.mockResolvedValue({ data: project({ id: "p1", name: "Renamed" }) });
    await store.update("p1", { name: "Renamed" });
    expect(mockApiPut).toHaveBeenCalledWith("/projects/p1", { name: "Renamed" });
    expect(store.projects.find((p) => p.id === "p1")?.name).toBe("Renamed");

    mockApiPut.mockResolvedValue({ data: project({ id: "p2", name: "Work 2" }) });
    await store.update("p2", { name: "Work 2" });
    expect(store.currentProject?.name).toBe("Work 2");

    mockApiPut.mockResolvedValue({ data: project({ id: "unknown" }) });
    await store.update("unknown", { name: "x" });
    expect(store.projects).toHaveLength(2);

    mockApiDelete.mockResolvedValue({});
    await store.remove("p2", "p1");
    expect(mockApiDelete).toHaveBeenCalledWith("/projects/p2", {
      params: { moveTasksTo: "p1" },
    });
    expect(store.currentProject).toBeNull();
    expect(store.projects.map((p) => p.id)).not.toContain("p2");

    await store.remove("p3");
    expect(mockApiDelete).toHaveBeenLastCalledWith("/projects/p3", {
      params: undefined,
    });
  });
});
