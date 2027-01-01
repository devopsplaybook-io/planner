import Fastify from "fastify";
import { FastifyInstance } from "fastify";
import fastifyMultipart from "@fastify/multipart";
import { Readable, Writable } from "stream";
import { TaskTemplatesRoutes } from "./TaskTemplatesRoutes";
import {
  TaskTemplatesAdd,
  TaskTemplatesDelete,
  TaskTemplatesGet,
  TaskTemplatesList,
  TaskTemplatesReplace,
  TaskTemplatesUpdate,
  addTemplateAttachment,
  addTemplateComment,
  deleteTemplateAttachment,
  deleteTemplateComment,
  getTemplateAttachment,
  getTemplateComment,
  updateTemplateComment,
} from "./TaskTemplatesData";
import { TaskTemplatesSchedulerRefresh } from "./TaskTemplatesScheduler";
import { createInstanceFromTemplate } from "./TaskTemplatesInstance";
import { AuthGetUserSession, AuthMustBeAuthenticated } from "../users/Auth";
import { UsersDataGet } from "../users/UsersData";
import { ProjectsDataGet } from "../projects/ProjectsData";
import { Task } from "../model/Task";
import { TaskTemplate } from "../model/TaskTemplate";
import { Project, ProjectUserAccess } from "../model/Project";
import { MAX_COMMENT_LENGTH } from "../utils/Validation";

jest.mock("fs-extra");

jest.mock("./TaskTemplatesData", () => ({
  TaskTemplatesAdd: jest.fn(),
  TaskTemplatesDelete: jest.fn(),
  TaskTemplatesGet: jest.fn(),
  TaskTemplatesList: jest.fn(async () => []),
  TaskTemplatesUpdate: jest.fn(),
  TaskTemplatesReplace: jest.fn(),
  addTemplateComment: jest.fn(),
  deleteTemplateComment: jest.fn(),
  getTemplateComment: jest.fn(),
  updateTemplateComment: jest.fn(),
  replaceTemplateAssignees: jest.fn(),
  replaceTemplateLabels: jest.fn(),
  addTemplateAttachment: jest.fn(),
  deleteTemplateAttachment: jest.fn(),
  getTemplateAttachment: jest.fn(),
  TaskTemplateRunsAdd: jest.fn(),
  TaskTemplateRunsGetLast: jest.fn(),
  TaskTemplatesListIdsByProject: jest.fn(async () => []),
}));

jest.mock("./TaskTemplatesScheduler", () => ({
  TaskTemplatesSchedulerRefresh: jest.fn(),
}));

jest.mock("./TaskTemplatesInstance", () => ({
  createInstanceFromTemplate: jest.fn(),
  buildTaskFromTemplate: jest.fn(),
  buildTemplateAttachmentCopyPath: jest.fn(),
}));

jest.mock("../users/Auth", () => ({
  AuthGetUserSession: jest.fn(),
  AuthMustBeAuthenticated: jest.fn(),
}));

jest.mock("../users/UsersData", () => ({
  UsersDataGet: jest.fn(),
}));

jest.mock("../projects/ProjectsData", () => ({
  ProjectsDataGet: jest.fn(),
}));

const userSession = {
  isAuthenticated: true,
  userId: "user-1",
  userName: "User",
  role: "user" as const,
};

const adminSession = {
  isAuthenticated: true,
  userId: "admin-1",
  userName: "Admin",
  role: "admin" as const,
};

function makeProject(
  visibility: string,
  userAccess: ProjectUserAccess[],
): Project {
  const project = new Project();
  project.name = "P";
  project.visibility = visibility;
  project.userAccess = userAccess;
  project.statuses = ["To Do", "Done"];
  return project;
}

const publicProject = makeProject("public", []);
const archivedProject = makeProject("public", []);
archivedProject.archived = true;
const commentProject = makeProject("restricted", [
  { userId: "user-1", permission: "comment" },
]);
const viewProject = makeProject("restricted", [
  { userId: "user-1", permission: "view" },
]);
const allProject = makeProject("restricted", [
  { userId: "user-1", permission: "all" },
]);
const hiddenProject = makeProject("restricted", [
  { userId: "user-2", permission: "all" },
]);

function makeTemplate(project: Project): TaskTemplate {
  const template = new TaskTemplate();
  template.projectId = project.id;
  template.title = "Weekly report";
  return template;
}

beforeEach(() => {
  jest.clearAllMocks();
  (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
  (AuthMustBeAuthenticated as jest.Mock).mockResolvedValue(undefined);
  (UsersDataGet as jest.Mock).mockResolvedValue({ id: "user-1", name: "User" });
  (TaskTemplatesReplace as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => {
  (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
});

describe("TaskTemplatesRoutes list and read", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await new TaskTemplatesRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("should answer 401 for unauthenticated list requests", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(401);
    expect(TaskTemplatesList).not.toHaveBeenCalled();
  });

  it("should scope the list to visible projects for non-admins", async () => {
    await app.inject({ method: "GET", url: "/" });
    expect(TaskTemplatesList).toHaveBeenCalledWith({
      projectId: undefined,
      projectIds: undefined,
      q: undefined,
      limit: 1000,
      offset: 0,
      visibleTo: { userId: "user-1" },
    });
  });

  it("should not scope the list for admins", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(adminSession);
    await app.inject({ method: "GET", url: "/" });
    expect(TaskTemplatesList).toHaveBeenCalledWith({
      projectId: undefined,
      projectIds: undefined,
      q: undefined,
      limit: 1000,
      offset: 0,
    });
  });

  it("should forward the project subtree and search filters", async () => {
    await app.inject({
      method: "GET",
      url: "/?projectId=p1&projectIds=p1,p2&q=report",
    });
    expect(TaskTemplatesList).toHaveBeenCalledWith({
      projectId: "p1",
      projectIds: ["p1", "p2"],
      q: "report",
      limit: 1000,
      offset: 0,
      visibleTo: { userId: "user-1" },
    });
  });

  it("should forward limit and offset for pagination", async () => {
    await app.inject({ method: "GET", url: "/?limit=5&offset=10" });
    expect(TaskTemplatesList).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 5, offset: 10 }),
    );
  });

  it("should answer 400 for an invalid limit or offset", async () => {
    for (const url of [
      "/?limit=1001",
      "/?limit=0",
      "/?limit=abc",
      "/?offset=-1",
    ]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toEqual(expect.stringContaining("Invalid:"));
    }
    expect(TaskTemplatesList).not.toHaveBeenCalled();
  });

  it("should return a template by id", async () => {
    const template = makeTemplate(publicProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({ method: "GET", url: `/${template.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().title).toBe("Weekly report");
    expect(res.json().automation).toEqual({
      scheduleCron: null,
      skipIfPreviousNotDone: false,
      addDateToTitle: false,
      instanceStatus: null,
    });
  });

  it("should answer 404 for a missing template", async () => {
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: "/nope" });
    expect(res.statusCode).toBe(404);
  });

  it("should answer 404 (not 403) for a template in a hidden project", async () => {
    const template = makeTemplate(hiddenProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(hiddenProject);
    const res = await app.inject({ method: "GET", url: `/${template.id}` });
    expect(res.statusCode).toBe(404);
  });
});

describe("TaskTemplatesRoutes create and update", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await new TaskTemplatesRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("should create a template with its automation section", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "Weekly report",
        automation: {
          scheduleCron: "0 9 * * 1",
          skipIfPreviousNotDone: true,
          addDateToTitle: true,
        },
        assignees: ["user-2"],
        labels: ["ops"],
      },
    });
    expect(res.statusCode).toBe(201);
    const created = (TaskTemplatesAdd as jest.Mock).mock.calls[0][0];
    expect(created.title).toBe("Weekly report");
    expect(created.scheduleCron).toBe("0 9 * * 1");
    expect(created.skipIfPreviousNotDone).toBe(true);
    expect(created.addDateToTitle).toBe(true);
    expect(created.assignees).toEqual([{ userId: "user-2" }]);
    expect(created.labels).toEqual(["ops"]);
    expect(TaskTemplatesSchedulerRefresh).toHaveBeenCalledWith(created.id);
  });

  it("should answer 400 for an invalid cron expression", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "T",
        automation: { scheduleCron: "not a cron" },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("cron");
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should create a template with a valid instanceStatus", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "Weekly report",
        automation: { instanceStatus: "Done" },
      },
    });
    expect(res.statusCode).toBe(201);
    const created = (TaskTemplatesAdd as jest.Mock).mock.calls[0][0];
    expect(created.instanceStatus).toBe("Done");
    expect(res.json().automation.instanceStatus).toBe("Done");
  });

  it("should answer 400 for an instanceStatus that is not a project status", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "T",
        automation: { instanceStatus: "Nonexistent" },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("instanceStatus");
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should clear the instanceStatus on create when null", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "T",
        automation: { instanceStatus: null },
      },
    });
    expect(res.statusCode).toBe(201);
    const created = (TaskTemplatesAdd as jest.Mock).mock.calls[0][0];
    expect(created.instanceStatus).toBeUndefined();
  });

  it("should answer 400 when the title is missing", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { projectId: publicProject.id },
    });
    expect(res.statusCode).toBe(400);
  });

  it("should answer 404 when creating in an invisible project", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(hiddenProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { projectId: hiddenProject.id, title: "T" },
    });
    expect(res.statusCode).toBe(404);
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should answer 400 when creating in an archived project", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(archivedProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { projectId: archivedProject.id, title: "T" },
    });
    expect(res.statusCode).toBe(400);
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should answer 403 for a view-level user", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(viewProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { projectId: viewProject.id, title: "T" },
    });
    expect(res.statusCode).toBe(403);
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should trim and de-duplicate the labels and assignees given at creation", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "Weekly report",
        labels: [" a ", "a", "b"],
        assignees: [" user-2 ", "user-2"],
      },
    });
    expect(res.statusCode).toBe(201);
    const created = (TaskTemplatesAdd as jest.Mock).mock.calls[0][0];
    expect(created.labels).toEqual(["a", "b"]);
    expect(created.assignees).toEqual([{ userId: "user-2" }]);
  });

  it("should reject invalid labels at creation with 400", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    for (const labels of ["urgent", [1], [""], ["x".repeat(101)]]) {
      const res = await app.inject({
        method: "POST",
        url: "/",
        payload: { projectId: publicProject.id, title: "T", labels },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toContain("labels");
    }
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should reject an unknown assignee at creation with 400", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    (UsersDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: {
        projectId: publicProject.id,
        title: "T",
        assignees: ["ghost"],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Invalid: assignees (unknown user: ghost)");
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should update the fields and replace assignees and labels", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: {
        title: "Renamed",
        automation: { scheduleCron: null, addDateToTitle: true },
        assignees: ["user-3"],
        labels: ["a", "b"],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(TaskTemplatesReplace).toHaveBeenCalledWith(
      template,
      ["user-3"],
      ["a", "b"],
    );
    expect(template.scheduleCron).toBeUndefined();
    expect(template.addDateToTitle).toBe(true);
    expect(TaskTemplatesSchedulerRefresh).toHaveBeenCalledWith(template.id);
  });

  it("should trim labels and reflect the validated lists in the update response", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { labels: [" a ", "a", "b"], assignees: [" user-2 "] },
    });
    expect(res.statusCode).toBe(201);
    expect(TaskTemplatesReplace).toHaveBeenCalledWith(
      template,
      ["user-2"],
      ["a", "b"],
    );
    expect(res.json().labels).toEqual(["a", "b"]);
    expect(res.json().assignees).toEqual([{ userId: "user-2" }]);
  });

  it("should reject invalid labels on update with 400 and write nothing", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { labels: [""] },
    });
    expect(res.statusCode).toBe(400);
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
  });

  it("should reject an unknown assignee on update with 400 and write nothing", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (UsersDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { assignees: ["ghost"] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Invalid: assignees (unknown user: ghost)");
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
  });

  it("should answer 400 for an invalid cron on update", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { automation: { scheduleCron: "99" } },
    });
    expect(res.statusCode).toBe(400);
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
  });

  it("should update the instanceStatus to a valid project status", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { automation: { instanceStatus: "Done" } },
    });
    expect(res.statusCode).toBe(201);
    expect(template.instanceStatus).toBe("Done");
  });

  it("should clear the instanceStatus on update when null", async () => {
    const template = makeTemplate(allProject);
    template.instanceStatus = "Done";
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { automation: { instanceStatus: null } },
    });
    expect(res.statusCode).toBe(201);
    expect(template.instanceStatus).toBeUndefined();
  });

  it("should answer 400 for an instanceStatus that is not a status of the project", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { automation: { instanceStatus: "Nonexistent" } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("instanceStatus");
    expect(TaskTemplatesUpdate).not.toHaveBeenCalled();
  });

  it("should validate the instanceStatus against the new project when the project changes", async () => {
    const template = makeTemplate(allProject);
    const otherProject = makeProject("public", []);
    otherProject.statuses = ["Doing", "Review", "Done"];
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === otherProject.id ? otherProject : allProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: {
        projectId: otherProject.id,
        automation: { instanceStatus: "Doing" },
      },
    });
    expect(res.statusCode).toBe(201);
    expect(template.projectId).toBe(otherProject.id);
    expect(template.instanceStatus).toBe("Doing");
  });

  it("should answer 400 for an instanceStatus that is not a status of the new project", async () => {
    const template = makeTemplate(allProject);
    const otherProject = makeProject("public", []);
    otherProject.statuses = ["Doing", "Review", "Done"];
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === otherProject.id ? otherProject : allProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: {
        projectId: otherProject.id,
        automation: { instanceStatus: "To Do" },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("instanceStatus");
    expect(TaskTemplatesUpdate).not.toHaveBeenCalled();
  });

  it("should clear a stored instanceStatus that the new project does not have when the project changes", async () => {
    const template = makeTemplate(allProject);
    template.instanceStatus = "To Do";
    const otherProject = makeProject("public", []);
    otherProject.statuses = ["Doing", "Review"];
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === otherProject.id ? otherProject : allProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { projectId: otherProject.id, title: "Moved" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().automation.instanceStatus).toBeNull();
    expect(template.instanceStatus).toBeUndefined();
    expect(TaskTemplatesReplace).toHaveBeenCalled();
  });

  it("should keep the stored instanceStatus when the new project has it", async () => {
    const template = makeTemplate(allProject);
    template.instanceStatus = "Done";
    const otherProject = makeProject("public", []);
    otherProject.statuses = ["Doing", "Done"];
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === otherProject.id ? otherProject : allProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { projectId: otherProject.id, title: "Moved" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().automation.instanceStatus).toBe("Done");
    expect(template.instanceStatus).toBe("Done");
  });

  it("should answer 400 for invalid title, description, priority and checklist on create", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    const invalid: Record<string, unknown>[] = [
      { projectId: publicProject.id, title: "a".repeat(201) },
      { projectId: publicProject.id, title: "T", description: "d".repeat(50001) },
      { projectId: publicProject.id, title: "T", priority: "urgent" },
      {
        projectId: publicProject.id,
        title: "T",
        checklist: Array.from({ length: 26 }, (_, i) => ({
          text: `item ${i}`,
          done: false,
        })),
      },
      {
        projectId: publicProject.id,
        title: "T",
        checklist: [{ text: "a".repeat(201), done: false }],
      },
      {
        projectId: publicProject.id,
        title: "T",
        checklist: [{ text: "item", done: "yes" }],
      },
    ];
    for (const payload of invalid) {
      const res = await app.inject({ method: "POST", url: "/", payload });
      expect(res.statusCode).toBe(400);
    }
    expect(TaskTemplatesAdd).not.toHaveBeenCalled();
  });

  it("should answer 400 for invalid title, description, priority and checklist on update and persist nothing", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const invalid: Record<string, unknown>[] = [
      { title: "a".repeat(201) },
      { description: "d".repeat(50001) },
      { priority: "urgent" },
      {
        checklist: Array.from({ length: 26 }, (_, i) => ({
          text: `item ${i}`,
          done: false,
        })),
      },
      { checklist: [{ text: "a".repeat(201), done: false }] },
      { checklist: [{ text: "item", done: "yes" }] },
    ];
    for (const payload of invalid) {
      const res = await app.inject({
        method: "PUT",
        url: `/${template.id}`,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
    expect(template.title).toBe("Weekly report");
  });

  it("should answer 403 when moving from a source project where the user cannot update", async () => {
    const template = makeTemplate(viewProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === template.projectId ? viewProject : publicProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { projectId: publicProject.id },
    });
    expect(res.statusCode).toBe(403);
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
    expect(template.projectId).toBe(viewProject.id);
  });

  it("should answer 400 when moving out of an archived source project", async () => {
    const template = makeTemplate(archivedProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockImplementation(async (id: string) =>
      id === template.projectId ? archivedProject : publicProject,
    );
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}`,
      payload: { projectId: publicProject.id, title: "Moved" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Project is archived");
    expect(TaskTemplatesReplace).not.toHaveBeenCalled();
    expect(template.projectId).toBe(archivedProject.id);
  });
});

describe("TaskTemplatesRoutes delete and create-instance", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await new TaskTemplatesRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("should answer 400 when deleting a template in an archived project", async () => {
    const template = makeTemplate(archivedProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(archivedProject);
    const res = await app.inject({ method: "DELETE", url: `/${template.id}` });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Project is archived");
    expect(TaskTemplatesDelete).not.toHaveBeenCalled();
  });

  it("should answer 403 when deleting with the update level (all required)", async () => {
    const template = makeTemplate(commentProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    const res = await app.inject({ method: "DELETE", url: `/${template.id}` });
    expect(res.statusCode).toBe(403);
    expect(TaskTemplatesDelete).not.toHaveBeenCalled();
  });

  it("should delete a template and refresh the scheduler", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const res = await app.inject({ method: "DELETE", url: `/${template.id}` });
    expect(res.statusCode).toBe(201);
    expect(TaskTemplatesDelete).toHaveBeenCalledWith(template.id);
    expect(TaskTemplatesSchedulerRefresh).toHaveBeenCalledWith(template.id);
  });

  it("should create a task instance from the template", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    const task = new Task();
    task.title = "Weekly report";
    (createInstanceFromTemplate as jest.Mock).mockResolvedValue(task);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/create-instance`,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().title).toBe("Weekly report");
    expect(createInstanceFromTemplate).toHaveBeenCalledWith(
      template,
      allProject,
    );
  });

  it("should answer 400 when the project is archived", async () => {
    const template = makeTemplate(archivedProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(archivedProject);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/create-instance`,
    });
    expect(res.statusCode).toBe(400);
    expect(createInstanceFromTemplate).not.toHaveBeenCalled();
  });

  it("should answer 403 for a view-level user", async () => {
    const template = makeTemplate(viewProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(viewProject);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/create-instance`,
    });
    expect(res.statusCode).toBe(403);
    expect(createInstanceFromTemplate).not.toHaveBeenCalled();
  });
});

describe("TaskTemplatesRoutes comments", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await new TaskTemplatesRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("should add a comment for a comment-level user", async () => {
    const template = makeTemplate(commentProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/comments`,
      payload: { text: "hello" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().text).toBe("hello");
    expect(res.json().userName).toBe("User");
    expect(addTemplateComment).toHaveBeenCalledTimes(1);
  });

  it("should answer 403 for a view-level user", async () => {
    const template = makeTemplate(viewProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(viewProject);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/comments`,
      payload: { text: "hello" },
    });
    expect(res.statusCode).toBe(403);
    expect(addTemplateComment).not.toHaveBeenCalled();
  });

  it("should answer 400 when the text is missing", async () => {
    const template = makeTemplate(commentProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/comments`,
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("should answer 400 for missing body, empty and oversized comment text on add and edit", async () => {
    const template = makeTemplate(commentProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    (getTemplateComment as jest.Mock).mockResolvedValue({
      id: "c1",
      userId: "user-1",
      text: "mine",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    const noBody = await app.inject({
      method: "POST",
      url: `/${template.id}/comments`,
    });
    expect(noBody.statusCode).toBe(400);
    const noBodyPut = await app.inject({
      method: "PUT",
      url: `/${template.id}/comments/c1`,
    });
    expect(noBodyPut.statusCode).toBe(400);
    for (const payload of [
      { text: "" },
      { text: "a".repeat(MAX_COMMENT_LENGTH + 1) },
      { text: 42 },
    ]) {
      const post = await app.inject({
        method: "POST",
        url: `/${template.id}/comments`,
        payload: payload as Record<string, unknown>,
      });
      expect(post.statusCode).toBe(400);
      const put = await app.inject({
        method: "PUT",
        url: `/${template.id}/comments/c1`,
        payload: payload as Record<string, unknown>,
      });
      expect(put.statusCode).toBe(400);
    }
    expect(addTemplateComment).not.toHaveBeenCalled();
    expect(updateTemplateComment).not.toHaveBeenCalled();
  });

  it("should accept template comments at MAX_COMMENT_LENGTH on add and edit and reject one over it", async () => {
    const template = makeTemplate(commentProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    (getTemplateComment as jest.Mock).mockResolvedValue({
      id: "c1",
      userId: "user-1",
      text: "mine",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    const atLimit = "a".repeat(MAX_COMMENT_LENGTH);
    const post = await app.inject({
      method: "POST",
      url: `/${template.id}/comments`,
      payload: { text: atLimit },
    });
    expect(post.statusCode).toBe(201);
    const put = await app.inject({
      method: "PUT",
      url: `/${template.id}/comments/c1`,
      payload: { text: atLimit },
    });
    expect(put.statusCode).toBe(200);
    for (const method of ["POST", "PUT"] as const) {
      const res = await app.inject({
        method,
        url:
          method === "POST"
            ? `/${template.id}/comments`
            : `/${template.id}/comments/c1`,
        payload: { text: "a".repeat(MAX_COMMENT_LENGTH + 1) },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe(
        `Invalid: text (must be at most ${MAX_COMMENT_LENGTH} characters)`,
      );
    }
  });

  it("should reject editing someone else's comment (non-admin)", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (getTemplateComment as jest.Mock).mockResolvedValue({
      id: "c1",
      userId: "user-2",
      text: "theirs",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}/comments/c1`,
      payload: { text: "mine now" },
    });
    expect(res.statusCode).toBe(403);
    expect(updateTemplateComment).not.toHaveBeenCalled();
  });

  it("should let an admin edit someone else's comment", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(adminSession);
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (getTemplateComment as jest.Mock)
      .mockResolvedValueOnce({
        id: "c1",
        userId: "user-2",
        text: "theirs",
        dateCreated: "2026-10-01T00:00:00.000Z",
      })
      .mockResolvedValueOnce({
        id: "c1",
        userId: "user-2",
        text: "edited",
        dateCreated: "2026-10-01T00:00:00.000Z",
      });
    const res = await app.inject({
      method: "PUT",
      url: `/${template.id}/comments/c1`,
      payload: { text: "edited" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().text).toBe("edited");
    expect(getTemplateComment).toHaveBeenCalledWith("c1", template.id);
  });

  it("should reject deleting someone else's comment (non-admin)", async () => {
    const template = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (getTemplateComment as jest.Mock).mockResolvedValue({
      id: "c1",
      userId: "user-2",
      text: "theirs",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    const res = await app.inject({
      method: "DELETE",
      url: `/${template.id}/comments/c1`,
    });
    expect(res.statusCode).toBe(403);
    expect(deleteTemplateComment).not.toHaveBeenCalled();
  });

  it("should answer 404 when a template comment is updated through another template", async () => {
    const templateWithComment = makeTemplate(allProject);
    const otherTemplate = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(otherTemplate);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (getTemplateComment as jest.Mock).mockImplementation(
      async (_commentId: string, templateId: string) =>
        templateId === templateWithComment.id
          ? {
              id: "c-a",
              userId: "user-1",
              text: "on A",
              dateCreated: "2026-10-01T00:00:00.000Z",
            }
          : null,
    );

    const res = await app.inject({
      method: "PUT",
      url: `/${otherTemplate.id}/comments/c-a`,
      payload: { text: "hijacked" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("Comment Not Found");
    expect(getTemplateComment).toHaveBeenCalledWith("c-a", otherTemplate.id);
    expect(updateTemplateComment).not.toHaveBeenCalled();
  });

  it("should answer 404 when a template comment is deleted through another template", async () => {
    const templateWithComment = makeTemplate(allProject);
    const otherTemplate = makeTemplate(allProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(otherTemplate);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(allProject);
    (getTemplateComment as jest.Mock).mockImplementation(
      async (_commentId: string, templateId: string) =>
        templateId === templateWithComment.id
          ? {
              id: "c-a",
              userId: "user-1",
              text: "on A",
              dateCreated: "2026-10-01T00:00:00.000Z",
            }
          : null,
    );

    const res = await app.inject({
      method: "DELETE",
      url: `/${otherTemplate.id}/comments/c-a`,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("Comment Not Found");
    expect(deleteTemplateComment).not.toHaveBeenCalled();
  });
});

describe("TaskTemplatesRoutes attachments", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(fastifyMultipart, { limits: { fileSize: 1024 } });
    await new TaskTemplatesRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  function upload(template: TaskTemplate, content: Buffer) {
    const boundary = "----jesttemplateboundary";
    const head = Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="file.bin"\r\n' +
        "Content-Type: application/octet-stream\r\n\r\n",
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    return app.inject({
      method: "POST",
      url: `/${template.id}/attachments`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([head, content, tail]),
    });
  }

  it("should reject an oversized attachment with 413 and remove the partial file", async () => {
    const template = makeTemplate(publicProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
    const mockFs = require("fs-extra") as any;
    mockFs.ensureDir.mockResolvedValue(undefined);
    mockFs.remove.mockResolvedValue(undefined);
    mockFs.createWriteStream.mockReturnValue(
      new Writable({ write(_chunk, _enc, cb) { cb(); } }),
    );

    const res = await upload(template, Buffer.alloc(2048, "a"));

    expect(res.statusCode).toBe(413);
    expect(res.json().error).toBe("File too large");
    expect(addTemplateAttachment).not.toHaveBeenCalled();
    expect(mockFs.remove).toHaveBeenCalledWith(
      expect.stringContaining("/attachments/task-templates/"),
    );
  });

  it("should accept an attachment of exactly the configured limit", async () => {
    const template = makeTemplate(publicProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
    const mockFs = require("fs-extra") as any;
    mockFs.ensureDir.mockResolvedValue(undefined);
    mockFs.createWriteStream.mockReturnValue(
      new Writable({ write(_chunk, _enc, cb) { cb(); } }),
    );

    const res = await upload(template, Buffer.alloc(1024, "a"));

    expect(res.statusCode).toBe(201);
    expect(res.json()).not.toHaveProperty("filePath");
    expect(addTemplateAttachment).toHaveBeenCalledTimes(1);
  });

  it("should answer 404 for a missing attachment", async () => {
    const template = makeTemplate(publicProject);
    (getTemplateAttachment as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "GET",
      url: `/${template.id}/attachments/att-1`,
    });
    expect(res.statusCode).toBe(404);
  });

  it("should answer 404 when the attachment belongs to another template", async () => {
    const template = makeTemplate(publicProject);
    (getTemplateAttachment as jest.Mock).mockResolvedValue({
      id: "att-1",
      templateId: "other-template",
      fileName: "f.pdf",
      filePath: "/data/attachments/task-templates/att-1.pdf",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    const res = await app.inject({
      method: "GET",
      url: `/${template.id}/attachments/att-1`,
    });
    expect(res.statusCode).toBe(404);
  });

  it("should answer 403 when deleting an attachment below the update level", async () => {
    const template = makeTemplate(commentProject);
    (getTemplateAttachment as jest.Mock).mockResolvedValue({
      id: "att-1",
      templateId: template.id,
      fileName: "f.pdf",
      filePath: "/data/attachments/task-templates/att-1.pdf",
      dateCreated: "2026-10-01T00:00:00.000Z",
    });
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(commentProject);
    const res = await app.inject({
      method: "DELETE",
      url: `/${template.id}/attachments/att-1`,
    });
    expect(res.statusCode).toBe(403);
    expect(deleteTemplateAttachment).not.toHaveBeenCalled();
  });

  it("should serve PDF files inline without a sandbox CSP", async () => {
    const template = makeTemplate(publicProject);
    (getTemplateAttachment as jest.Mock).mockResolvedValue({
      id: "att-pdf",
      templateId: template.id,
      fileName: "spec.pdf",
      filePath: "/data/attachments/task-templates/att-pdf.pdf",
      dateCreated: "2026-10-18T00:00:00.000Z",
    });
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
    const mockFs = require("fs-extra") as any;
    mockFs.pathExists.mockResolvedValue(true);
    mockFs.createReadStream.mockReturnValue(Readable.from(["pdf-bytes"]));

    const res = await app.inject({
      method: "GET",
      url: `/${template.id}/attachments/att-pdf?inline=true`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain("inline");
    // A sandbox CSP blocks the browser's built-in PDF viewer
    expect(res.headers["content-security-policy"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("should encode non-ASCII template attachment file names per RFC 6266", async () => {
    const template = makeTemplate(publicProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    (getTemplateAttachment as jest.Mock).mockResolvedValue({
      id: "att-unicode",
      templateId: template.id,
      fileName: "Résumé final.pdf",
      filePath: "/data/attachments/task-templates/att-unicode.pdf",
      dateCreated: "2026-10-18T00:00:00.000Z",
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
    const mockFs = require("fs-extra") as any;
    mockFs.pathExists.mockResolvedValue(true);
    mockFs.createReadStream.mockReturnValue(Readable.from(["pdf-bytes"]));

    const inline = await app.inject({
      method: "GET",
      url: `/${template.id}/attachments/att-unicode?inline=true`,
    });
    expect(inline.statusCode).toBe(200);
    expect(inline.headers["content-disposition"]).toBe(
      `inline; filename="R_sum_ final.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20final.pdf`,
    );

    const download = await app.inject({
      method: "GET",
      url: `/${template.id}/attachments/att-unicode`,
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toBe(
      `attachment; filename="R_sum_ final.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20final.pdf`,
    );
  });
});

describe("TaskTemplatesRoutes attachment data dir", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(fastifyMultipart, { limits: { fileSize: 1024 } });
    await new TaskTemplatesRoutes("/custom-data").getRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (AuthMustBeAuthenticated as jest.Mock).mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await app.close();
  });

  it("should store uploads under the configured data dir", async () => {
    const template = makeTemplate(publicProject);
    (TaskTemplatesGet as jest.Mock).mockResolvedValue(template);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(publicProject);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
    const mockFs = require("fs-extra") as any;
    mockFs.ensureDir.mockResolvedValue(undefined);
    mockFs.createWriteStream.mockReturnValue(
      new Writable({ write(_chunk, _enc, cb) { cb(); } }),
    );

    const boundary = "----jesttemplatedatadir";
    const head = Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="file.bin"\r\n' +
        "Content-Type: application/octet-stream\r\n\r\n",
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const res = await app.inject({
      method: "POST",
      url: `/${template.id}/attachments`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([head, Buffer.alloc(64, "a"), tail]),
    });

    expect(res.statusCode).toBe(201);
    expect(mockFs.ensureDir).toHaveBeenCalledWith(
      "/custom-data/attachments/task-templates",
    );
    expect(addTemplateAttachment).toHaveBeenCalledTimes(1);
    const filePath = (addTemplateAttachment as jest.Mock).mock.calls[0][2];
    expect(filePath.startsWith("/custom-data/attachments/task-templates/")).toBe(
      true,
    );
  });
});
