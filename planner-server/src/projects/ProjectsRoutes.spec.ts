/* eslint-disable @typescript-eslint/no-explicit-any */
import Fastify from "fastify";
import { FastifyInstance } from "fastify";
import {
  normalizeStatusSelection,
  validateProjectStatusSelection,
  validateUserAccessWrite,
  ProjectsRoutes,
} from "./ProjectsRoutes";
import {
  ProjectsDataAdd,
  ProjectsDataClearInvalidTemplateStatuses,
  ProjectsDataDelete,
  ProjectsDataGet,
  ProjectsDataList,
  ProjectsDataResetRemovedStatuses,
  ProjectsDataUpdate,
  ProjectsDataUpdateName,
  ProjectsDataCountOpenTasks,
} from "./ProjectsData";
import { AuthGetUserSession, AuthMustBeAdmin } from "../users/Auth";
import { Project } from "../model/Project";

jest.mock("./ProjectsData", () => ({
  ProjectsDataAdd: jest.fn(),
  ProjectsDataClearInvalidTemplateStatuses: jest.fn(),
  ProjectsDataDelete: jest.fn(),
  ProjectsDataGet: jest.fn(),
  ProjectsDataList: jest.fn(),
  ProjectsDataListByIds: jest.fn(async () => []),
  ProjectsDataResetRemovedStatuses: jest.fn(),
  ProjectsDataUpdate: jest.fn(),
  ProjectsDataUpdateName: jest.fn(),
  ProjectsDataCountOpenTasks: jest.fn(),
}));

jest.mock("../utils/DbUtils", () => ({
  DbUtilsTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()),
}));

jest.mock("../tasktemplates/TaskTemplatesData", () => ({
  TaskTemplatesListIdsByProject: jest.fn(async () => []),
}));

jest.mock("../tasktemplates/TaskTemplatesScheduler", () => ({
  TaskTemplatesSchedulerRefresh: jest.fn(),
}));

jest.mock("../statuses/StatusesData", () => ({
  StatusesCatalogGet: jest.fn(async () => [
    { name: "To Do", color: "#3b82f6" },
    { name: "In Progress", color: "#f59e0b" },
    { name: "Done", color: "#22c55e" },
  ]),
}));

jest.mock("../users/Auth", () => ({
  AuthGetUserSession: jest.fn(),
  AuthMustBeAuthenticated: jest.fn(),
  AuthMustBeAdmin: jest.fn(),
}));

const CATALOG = [
  { name: "Backlog", color: "#6b7280" },
  { name: "To Do", color: "#3b82f6" },
  { name: "In Progress", color: "#f59e0b" },
  { name: "Review", color: "#a855f7" },
  { name: "Done", color: "#22c55e" },
];

describe("validateProjectStatusSelection", () => {
  it("should return null for a valid selection from the catalog", () => {
    expect(
      validateProjectStatusSelection(["To Do", "In Progress", "Done"], CATALOG),
    ).toBeNull();
    expect(validateProjectStatusSelection(["Backlog", "Done"], CATALOG)).toBeNull();
  });

  it("should reject arrays with fewer than 2 items", () => {
    expect(validateProjectStatusSelection(["Done"], CATALOG)).toBe(
      "At least 2 statuses are required",
    );
    expect(validateProjectStatusSelection([], CATALOG)).toBe(
      "At least 2 statuses are required",
    );
  });

  it("should reject when Done is missing", () => {
    expect(validateProjectStatusSelection(["To Do", "In Progress"], CATALOG)).toBe(
      '"Done" must be included',
    );
  });

  it("should reject duplicate statuses", () => {
    expect(validateProjectStatusSelection(["To Do", "To Do", "Done"], CATALOG)).toBe(
      "Duplicate statuses are not allowed",
    );
  });

  it("should reject empty-string statuses", () => {
    expect(validateProjectStatusSelection(["To Do", "", "Done"], CATALOG)).toBe(
      "All statuses must be non-empty strings",
    );
  });

  it("should reject statuses that are not in the catalog", () => {
    expect(
      validateProjectStatusSelection(["To Do", "Archived", "Done"], CATALOG),
    ).toBe("Unknown statuses: Archived");
    expect(
      validateProjectStatusSelection(["Foo", "Bar", "Done"], CATALOG),
    ).toBe("Unknown statuses: Foo, Bar");
  });

  it("should reject non-array input", () => {
    expect(
      validateProjectStatusSelection(null as unknown as string[], CATALOG),
    ).toBe("At least 2 statuses are required");
  });
});

describe("normalizeStatusSelection", () => {
  it("should order the selection according to the catalog", () => {
    expect(
      normalizeStatusSelection(["Done", "To Do", "In Progress"], CATALOG),
    ).toEqual(["To Do", "In Progress", "Done"]);
    expect(normalizeStatusSelection(["Review", "Done"], CATALOG)).toEqual([
      "Review",
      "Done",
    ]);
  });

  it("should drop statuses that are not in the catalog", () => {
    expect(normalizeStatusSelection(["To Do", "Archived", "Done"], CATALOG)).toEqual([
      "To Do",
      "Done",
    ]);
  });
});

describe("validateUserAccessWrite", () => {
  it("should accept the legacy string-array form", () => {
    expect(validateUserAccessWrite(["user-1", "user-2"])).toBeNull();
  });

  it("should accept object entries with a known permission", () => {
    for (const permission of ["all", "update", "comment", "view"]) {
      expect(
        validateUserAccessWrite([{ userId: "user-1", permission }]),
      ).toBeNull();
    }
    expect(validateUserAccessWrite([{ userId: "user-1" }])).toBeNull();
  });

  it("should reject object entries with an unknown permission", () => {
    expect(validateUserAccessWrite([{ userId: "user-1", permission: "admin" }])).toBe(
      "Invalid: userAccess (unknown permission 'admin')",
    );
    expect(
      validateUserAccessWrite([{ userId: "user-1", permission: 42 }]),
    ).toBe("Invalid: userAccess (unknown permission '42')");
  });

  it("should accept non-array and legacy-agnostic input", () => {
    expect(validateUserAccessWrite(undefined)).toBeNull();
    expect(validateUserAccessWrite(null)).toBeNull();
    expect(validateUserAccessWrite([])).toBeNull();
  });
});

describe("ProjectsRoutes admin enforcement", () => {
  let app: FastifyInstance;

  const userSession = {
    isAuthenticated: true,
    userId: "user-1",
    userName: "User",
    role: "user" as const,
  };

  function denyNonAdmin() {
    (AuthMustBeAdmin as jest.Mock).mockImplementation(
      async (_req: any, res: any) => {
        res.status(403).send({ error: "Access Denied" });
        throw new Error("Access Denied");
      },
    );
  }

  beforeAll(async () => {
    app = Fastify();
    await new ProjectsRoutes().getRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataAdd as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataUpdateName as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataResetRemovedStatuses as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataClearInvalidTemplateStatuses as jest.Mock).mockResolvedValue(
      undefined,
    );
  });

  afterAll(async () => {
    await app.close();
  });

  // ==================== CREATE ====================
  it("should reject project creation for a non-admin user", async () => {
    denyNonAdmin();
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "New Project" },
    });
    expect(res.statusCode).toBe(403);
    expect(ProjectsDataAdd).not.toHaveBeenCalled();
  });

  it("should reject project creation for an unauthenticated request", async () => {
    denyNonAdmin();
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "New Project" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("should create a project for an admin", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataAdd as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "New Project", statuses: ["To Do", "Done"] },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataAdd).toHaveBeenCalledTimes(1);
    const created = (ProjectsDataAdd as jest.Mock).mock.calls[0][0] as Project;
    expect(created.name).toBe("New Project");
    expect(created.statuses).toEqual(["To Do", "Done"]);
  });

  it("should store the per-user permission levels on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataAdd as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        name: "New Project",
        userAccess: [
          { userId: "user-1", permission: "view" },
          { userId: "user-2", permission: "update" },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const created = (ProjectsDataAdd as jest.Mock).mock.calls[0][0] as Project;
    expect(created.userAccess).toEqual([
      { userId: "user-1", permission: "view" },
      { userId: "user-2", permission: "update" },
    ]);
    expect(res.json().userAccess).toEqual(created.userAccess);
  });

  it("should normalize the legacy string userAccess form on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataAdd as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "New Project", userAccess: ["user-1"] },
    });
    expect(res.statusCode).toBe(201);
    const created = (ProjectsDataAdd as jest.Mock).mock.calls[0][0] as Project;
    expect(created.userAccess).toEqual([{ userId: "user-1", permission: "all" }]);
    expect(res.json().userAccess).toEqual(created.userAccess);
  });

  it("should reject an unknown permission with 400 on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        name: "New Project",
        userAccess: [{ userId: "user-1", permission: "owner" }],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Invalid: userAccess (unknown permission 'owner')",
    );
    expect(ProjectsDataAdd).not.toHaveBeenCalled();
  });

  it("should reject invalid visibility values with 400 on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    for (const visibility of ["privat", ""]) {
      const res = await app.inject({
        method: "POST",
        url: "/",
        payload: { name: "New Project", visibility },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Invalid visibility");
    }
    expect(ProjectsDataAdd).not.toHaveBeenCalled();
  });

  it("should accept public and restricted visibility on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataAdd as jest.Mock).mockResolvedValue(undefined);
    for (const visibility of ["public", "restricted"]) {
      const res = await app.inject({
        method: "POST",
        url: "/",
        payload: { name: `Project ${visibility}`, visibility },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().visibility).toBe(visibility);
    }
    expect(ProjectsDataAdd).toHaveBeenCalledTimes(2);
  });

  // ==================== UPDATE ====================
  it("should reject project update for a non-admin user", async () => {
    denyNonAdmin();
    const res = await app.inject({
      method: "PUT",
      url: "/project-1",
      payload: { name: "Renamed" },
    });
    expect(res.statusCode).toBe(403);
    expect(ProjectsDataGet).not.toHaveBeenCalled();
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should update a project for an admin", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.name = "Old Name";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: {
        name: "Renamed",
        visibility: "restricted",
        userAccess: ["user-1"],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(project.name).toBe("Renamed");
    expect(project.visibility).toBe("restricted");
    expect(project.userAccess).toEqual([{ userId: "user-1", permission: "all" }]);
    expect(ProjectsDataUpdate).toHaveBeenCalledWith(project, [
      { userId: "user-1", permission: "all" },
    ]);
  });

  it("should store the per-user permission levels on update", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.name = "Old Name";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: {
        visibility: "restricted",
        userAccess: [
          { userId: "user-1", permission: "view" },
          { userId: "user-2", permission: "comment" },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataUpdate).toHaveBeenCalledWith(project, [
      { userId: "user-1", permission: "view" },
      { userId: "user-2", permission: "comment" },
    ]);
    expect(res.json().userAccess).toEqual([
      { userId: "user-1", permission: "view" },
      { userId: "user-2", permission: "comment" },
    ]);
  });

  it("should reject an unknown permission with 400 on update", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: {
        userAccess: [{ userId: "user-1", permission: "sudo" }],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Invalid: userAccess (unknown permission 'sudo')",
    );
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should not answer 201 when the transactional update fails", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.name = "Old Name";
    project.userAccess = [{ userId: "user-1", permission: "all" }];
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataUpdate as jest.Mock).mockRejectedValueOnce(
      new Error("FOREIGN KEY constraint failed"),
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: {
        visibility: "restricted",
        userAccess: [{ userId: "ghost", permission: "view" }],
      },
    });
    expect(res.statusCode).not.toBe(201);
    expect(ProjectsDataUpdate).toHaveBeenCalledWith(project, [
      { userId: "ghost", permission: "view" },
    ]);
  });

  it("should return 404 when an admin updates a missing project", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "PUT",
      url: "/missing",
      payload: { name: "Renamed" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("should reject invalid visibility values with 400 on update", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.name = "Old Name";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    for (const visibility of ["privat", ""]) {
      const res = await app.inject({
        method: "PUT",
        url: `/${project.id}`,
        payload: { visibility },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Invalid visibility");
    }
    expect(project.visibility).toBe("public");
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should accept public and restricted visibility on update", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.name = "Old Name";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    for (const visibility of ["restricted", "public"]) {
      const res = await app.inject({
        method: "PUT",
        url: `/${project.id}`,
        payload: { visibility },
      });
      expect(res.statusCode).toBe(201);
      expect(project.visibility).toBe(visibility);
    }
    expect(ProjectsDataUpdate).toHaveBeenCalledTimes(2);
  });

  // ==================== ARCHIVE ====================
  it("should refuse to archive a project with tasks that are not Done", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataCountOpenTasks as jest.Mock).mockResolvedValue(2);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: { archived: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("2 task(s) are not Done");
    expect(project.archived).toBe(false);
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should archive a project when all its tasks are Done", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataCountOpenTasks as jest.Mock).mockResolvedValue(0);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: { archived: true },
    });
    expect(res.statusCode).toBe(201);
    expect(project.archived).toBe(true);
    expect(res.json().archived).toBe(true);
    expect(ProjectsDataUpdate).toHaveBeenCalledWith(project, undefined);
  });

  it("should allow un-archiving a project", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.archived = true;
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataUpdate as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "PUT",
      url: `/${project.id}`,
      payload: { archived: false },
    });
    expect(res.statusCode).toBe(201);
    expect(project.archived).toBe(false);
    expect(res.json().archived).toBe(false);
    expect(ProjectsDataCountOpenTasks).not.toHaveBeenCalled();
  });

  it("should reject every other update while the project is archived", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.archived = true;
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const payloads = [
      { name: "Renamed" },
      { description: "New description" },
      { statuses: ["To Do", "Done"] },
      { visibility: "restricted" },
      { userAccess: ["user-1"] },
      { archived: false, name: "Renamed while un-archiving" },
    ];
    for (const payload of payloads) {
      const res = await app.inject({
        method: "PUT",
        url: `/${project.id}`,
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Archived projects cannot be updated");
    }
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  // ==================== DELETE ====================
  it("should reject project deletion for a non-admin user", async () => {
    denyNonAdmin();
    const res = await app.inject({
      method: "DELETE",
      url: "/project-1",
    });
    expect(res.statusCode).toBe(403);
    expect(ProjectsDataDelete).not.toHaveBeenCalled();
  });

  it("should delete a project for an admin", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataDelete as jest.Mock).mockResolvedValue(0);
    const res = await app.inject({
      method: "DELETE",
      url: `/${project.id}`,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ tasksMoved: 0 });
    expect(ProjectsDataDelete).toHaveBeenCalledWith(project.id, null);
  });

  it("should move the project's tasks when a destination project is given", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const source = new Project();
    source.id = "source";
    const target = new Project();
    target.id = "target";
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === "source" ? source : target,
    );
    (ProjectsDataDelete as jest.Mock).mockResolvedValue(7);
    const res = await app.inject({
      method: "DELETE",
      url: "/source?moveTasksTo=target",
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ tasksMoved: 7 });
    expect(ProjectsDataDelete).toHaveBeenCalledWith("source", target);
  });

  it("should refuse to move tasks to a missing or archived project", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const source = new Project();
    source.id = "source";
    const archived = new Project();
    archived.id = "archived";
    archived.archived = true;
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) => {
      if (id === "source") return source;
      if (id === "archived") return archived;
      return null;
    });

    const missing = await app.inject({
      method: "DELETE",
      url: "/source?moveTasksTo=unknown",
    });
    expect(missing.statusCode).toBe(404);

    const archivedRes = await app.inject({
      method: "DELETE",
      url: "/source?moveTasksTo=archived",
    });
    expect(archivedRes.statusCode).toBe(400);
    expect(archivedRes.json().error).toBe(
      "Cannot move tasks to an archived project",
    );
    expect(ProjectsDataDelete).not.toHaveBeenCalled();
  });

  it("should refuse to move tasks to the project being deleted", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const source = new Project();
    source.id = "source";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(source);
    const res = await app.inject({
      method: "DELETE",
      url: "/source?moveTasksTo=source",
    });
    expect(res.statusCode).toBe(400);
    expect(ProjectsDataDelete).not.toHaveBeenCalled();
  });

  it("should refuse to delete the default project", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.isDefault = true;
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({
      method: "DELETE",
      url: `/${project.id}`,
    });
    expect(res.statusCode).toBe(400);
    expect(ProjectsDataDelete).not.toHaveBeenCalled();
  });

  // ==================== HIERARCHY ====================
  it("should normalize the project name on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "  Home / Parents " },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataAdd).toHaveBeenCalledTimes(1);
    const created = (ProjectsDataAdd as jest.Mock).mock.calls[0][0] as Project;
    expect(created.name).toBe("Home/Parents");
  });

  it("should reject a name with no segments on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: " / " },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: Name");
    expect(ProjectsDataAdd).not.toHaveBeenCalled();
  });

  it("should reject a duplicate project name case-insensitively on create", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      { id: "p1", name: "Home" },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "home" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('A project named "home" already exists');
    expect(ProjectsDataAdd).not.toHaveBeenCalled();
  });

  it("should allow renaming a project to its own name", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([project]);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "home" },
    });
    expect(res.statusCode).toBe(201);
    expect(project.name).toBe("home");
    expect(ProjectsDataUpdate).toHaveBeenCalled();
  });

  it("should reject renaming a project to another project's name case-insensitively", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Old";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      { id: "p2", name: "Home" },
    ]);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "HOME" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('A project named "HOME" already exists');
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should refuse to delete a project that still has sub-projects", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      { id: "p2", name: "Home/Parents" },
    ]);
    const res = await app.inject({ method: "DELETE", url: "/p1" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Cannot delete: delete or move the sub-projects first",
    );
    expect(ProjectsDataDelete).not.toHaveBeenCalled();
  });

  it("should delete a project once its sub-projects were moved elsewhere", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      { id: "p2", name: "Family/Parents" },
      { id: "p3", name: "Homework" },
    ]);
    (ProjectsDataDelete as jest.Mock).mockResolvedValue(0);
    const res = await app.inject({ method: "DELETE", url: "/p1" });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataDelete).toHaveBeenCalledWith("p1", null);
  });

  it("should cascade rename all nested descendants in one transaction", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    const child = new Project();
    child.id = "p2";
    child.name = "Home/Parents";
    const grandchild = new Project();
    grandchild.id = "p3";
    grandchild.name = "Home/Parents/Kids";
    const sibling = new Project();
    sibling.id = "p4";
    sibling.name = "Homework";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      child,
      grandchild,
      sibling,
    ]);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "Family", cascadeRename: true },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataUpdateName).toHaveBeenCalledTimes(2);
    expect(ProjectsDataUpdateName).toHaveBeenCalledWith(
      "p2",
      "Family/Parents",
    );
    expect(ProjectsDataUpdateName).toHaveBeenCalledWith(
      "p3",
      "Family/Parents/Kids",
    );
    expect(ProjectsDataUpdateName).not.toHaveBeenCalledWith(
      "p4",
      expect.anything(),
    );
    expect(ProjectsDataUpdate).toHaveBeenCalledTimes(1);
  });

  it("should leave descendant names untouched without cascadeRename", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      { id: "p2", name: "Home/Parents" },
    ]);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "Family" },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataUpdateName).not.toHaveBeenCalled();
  });

  it("should refuse cascade rename when a descendant is archived", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    const archivedChild = new Project();
    archivedChild.id = "p2";
    archivedChild.name = "Home/Archive";
    archivedChild.archived = true;
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      project,
      archivedChild,
    ]);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "Family", cascadeRename: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("is archived");
    expect(project.name).toBe("Home");
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
    expect(ProjectsDataUpdateName).not.toHaveBeenCalled();
  });

  it("should reject a non-boolean cascadeRename on update", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { name: "Family", cascadeRename: "yes" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Invalid: cascadeRename (must be a boolean)");
    expect(ProjectsDataUpdate).not.toHaveBeenCalled();
  });

  it("should reset removed task statuses and clear stale template statuses", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    project.statuses = ["To Do", "In Progress", "Done"];
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { statuses: ["To Do", "Done"] },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataResetRemovedStatuses).toHaveBeenCalledWith("p1", [
      "To Do",
      "Done",
    ]);
    expect(ProjectsDataClearInvalidTemplateStatuses).toHaveBeenCalledWith(
      "p1",
      ["To Do", "Done"],
    );
  });

  it("should not touch task or template statuses when statuses are unchanged", async () => {
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    const project = new Project();
    project.id = "p1";
    project.name = "Home";
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({
      method: "PUT",
      url: "/p1",
      payload: { description: "new" },
    });
    expect(res.statusCode).toBe(201);
    expect(ProjectsDataResetRemovedStatuses).not.toHaveBeenCalled();
    expect(ProjectsDataClearInvalidTemplateStatuses).not.toHaveBeenCalled();
  });

  // ==================== READ (all authenticated users) ====================
  it("should scope the project list to the user's projects for non-admins", async () => {
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);
    await app.inject({ method: "GET", url: "/" });
    expect(ProjectsDataList).toHaveBeenCalledWith("user-1");
  });

  it("should list all projects for admins (visibility bypass)", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: true,
      userId: "admin-1",
      userName: "Admin",
      role: "admin",
    });
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);
    await app.inject({ method: "GET", url: "/" });
    expect(ProjectsDataList).toHaveBeenCalledWith(undefined);
  });

  it("should list projects for any authenticated user", async () => {
    const project = new Project();
    (ProjectsDataList as jest.Mock).mockResolvedValue([project]);
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([project.toTransportJson()]);
  });

  it("should get a project by id for any authenticated user", async () => {
    const project = new Project();
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({ method: "GET", url: `/${project.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(project.toTransportJson());
  });

  it("should return 404 for a restricted project the user cannot see", async () => {
    const project = new Project();
    project.name = "Restricted";
    project.visibility = "restricted";
    project.userAccess = [{ userId: "user-2", permission: "all" }];
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({ method: "GET", url: `/${project.id}` });
    expect(res.statusCode).toBe(404);
  });

  it("should return a restricted project to a member", async () => {
    const project = new Project();
    project.name = "Restricted";
    project.visibility = "restricted";
    project.userAccess = [{ userId: "user-1", permission: "all" }];
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({ method: "GET", url: `/${project.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(project.toTransportJson());
  });

  it("should return any project to an admin", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: true,
      userId: "admin-1",
      userName: "Admin",
      role: "admin",
    });
    const project = new Project();
    project.name = "Restricted";
    project.visibility = "restricted";
    project.userAccess = [{ userId: "user-2", permission: "all" }];
    (ProjectsDataGet as jest.Mock).mockResolvedValue(project);
    const res = await app.inject({ method: "GET", url: `/${project.id}` });
    expect(res.statusCode).toBe(200);
  });

  it("should return 404 for a missing project", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: "/missing" });
    expect(res.statusCode).toBe(404);
  });

  it("should reject reads for unauthenticated requests with 401", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(401);
  });
});
