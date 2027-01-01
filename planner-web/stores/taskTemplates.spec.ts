import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import { useTaskTemplatesStore, type TaskTemplate } from "./taskTemplates";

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

function template(overrides: Partial<TaskTemplate> = {}): TaskTemplate {
  return {
    id: "t1",
    projectId: "p1",
    title: "Weekly",
    description: "",
    priority: "medium",
    checklist: [],
    automation: {
      scheduleCron: null,
      skipIfPreviousNotDone: false,
      addDateToTitle: false,
      instanceStatus: null,
    },
    assignees: [],
    comments: [],
    attachments: [],
    labels: [],
    dateCreated: "2027-01-01T10:00:00.000Z",
    dateUpdated: "2027-01-01T10:00:00.000Z",
    ...overrides,
  };
}

const comment = {
  id: "c1",
  userId: "u1",
  text: "hello",
  dateCreated: "2027-01-01T10:00:00.000Z",
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("taskTemplates store", () => {
  it("fetches lists with query params and fetches by id", async () => {
    const store = useTaskTemplatesStore();
    const list = [template()];
    mockApiGet.mockResolvedValue({ data: list });
    await store.fetchAll({
      projectId: "p1",
      projectIds: ["p1", "p2"],
      q: "week",
    });
    expect(mockApiGet).toHaveBeenCalledWith("/task-templates", {
      params: { projectId: "p1", projectIds: "p1,p2", q: "week" },
    });
    expect(store.templates).toEqual(list);

    mockApiGet.mockResolvedValue({ data: template({ id: "t2" }) });
    await store.fetchAll({});
    expect(mockApiGet).toHaveBeenLastCalledWith("/task-templates", {
      params: {},
    });

    mockApiGet.mockResolvedValue({ data: template({ id: "t2" }) });
    const fetched = await store.fetchById("t2");
    expect(mockApiGet).toHaveBeenLastCalledWith("/task-templates/t2");
    expect(fetched.id).toBe("t2");
    expect(store.currentTemplate?.id).toBe("t2");
  });

  it("creates, updates, removes and instantiates templates", async () => {
    const store = useTaskTemplatesStore();
    store.templates = [template({ id: "t0" })];
    store.currentTemplate = template({ id: "t0" });

    mockApiPost.mockResolvedValue({ data: template({ id: "t1" }) });
    const created = await store.create({ projectId: "p1", title: "Weekly" });
    expect(mockApiPost).toHaveBeenCalledWith("/task-templates", {
      projectId: "p1",
      title: "Weekly",
    });
    expect(created.id).toBe("t1");
    expect(store.templates.map((t) => t.id)).toEqual(["t1", "t0"]);

    mockApiPut.mockResolvedValue({
      data: template({ id: "t0", title: "Renamed" }),
    });
    await store.update("t0", { title: "Renamed" });
    expect(mockApiPut).toHaveBeenCalledWith("/task-templates/t0", {
      title: "Renamed",
    });
    expect(store.templates.find((t) => t.id === "t0")?.title).toBe("Renamed");
    expect(store.currentTemplate?.title).toBe("Renamed");

    mockApiPost.mockResolvedValue({ data: { taskId: "task-9" } });
    expect(await store.createInstance("t1")).toEqual({ taskId: "task-9" });
    expect(mockApiPost).toHaveBeenCalledWith(
      "/task-templates/t1/create-instance",
    );

    mockApiDelete.mockResolvedValue({});
    await store.remove("t0");
    expect(mockApiDelete).toHaveBeenCalledWith("/task-templates/t0");
    expect(store.templates.map((t) => t.id)).toEqual(["t1"]);
    expect(store.currentTemplate).toBeNull();
  });

  it("manages comments on both the list and the current template", async () => {
    const store = useTaskTemplatesStore();
    const listed = template({ id: "t1", comments: [{ ...comment }] });
    const current = template({ id: "t1", comments: [{ ...comment }] });
    store.templates = [listed, template({ id: "t2" })];
    store.currentTemplate = current;

    const added = { ...comment, id: "c2", text: "second" };
    mockApiPost.mockResolvedValue({ data: added });
    await store.addComment("t1", "second");
    expect(mockApiPost).toHaveBeenCalledWith("/task-templates/t1/comments", {
      text: "second",
    });
    expect(store.templates[0]!.comments).toHaveLength(2);
    expect(store.currentTemplate?.comments).toHaveLength(2);

    const updated = { ...comment, text: "edited" };
    mockApiPut.mockResolvedValue({ data: updated });
    await store.updateComment("t1", "c1", "edited");
    expect(mockApiPut).toHaveBeenCalledWith(
      "/task-templates/t1/comments/c1",
      { text: "edited" },
    );
    expect(store.templates[0]!.comments[0]!.text).toBe("edited");
    expect(store.currentTemplate?.comments[0]!.text).toBe("edited");

    mockApiDelete.mockResolvedValue({});
    await store.deleteComment("t1", "c1");
    expect(mockApiDelete).toHaveBeenCalledWith(
      "/task-templates/t1/comments/c1",
    );
    expect(store.templates[0]!.comments.map((c) => c.id)).toEqual(["c2"]);
    expect(store.currentTemplate?.comments.map((c) => c.id)).toEqual(["c2"]);
  });

  it("updates comments even when the template is only the current one", async () => {
    const store = useTaskTemplatesStore();
    const current = template({ id: "t1", comments: [comment] });
    store.currentTemplate = current;
    mockApiPut.mockResolvedValue({ data: { ...comment, text: "current" } });
    await store.updateComment("t1", "c1", "current");
    expect(store.currentTemplate?.comments[0]!.text).toBe("current");
    mockApiDelete.mockResolvedValue({});
    await store.deleteComment("t1", "c1");
    expect(store.currentTemplate?.comments).toEqual([]);
  });

  it("uploads and deletes attachments on both the list and current template", async () => {
    const store = useTaskTemplatesStore();
    const listed = template({ id: "t1" });
    const current = template({ id: "t1" });
    store.templates = [listed];
    store.currentTemplate = current;
    const file = new File(["x"], "doc.txt", { type: "text/plain" });
    const attachment = {
      id: "a1",
      fileName: "doc.txt",
      dateCreated: "2027-01-01T10:00:00.000Z",
    };
    mockApiPost.mockResolvedValue({ data: attachment });
    await store.uploadAttachment("t1", file);
    expect(mockApiPost).toHaveBeenCalledWith(
      "/task-templates/t1/attachments",
      expect.any(FormData),
      { headers: { "Content-Type": "multipart/form-data" } },
    );
    expect(store.templates[0]!.attachments).toEqual([attachment]);
    expect(store.currentTemplate?.attachments).toEqual([attachment]);

    mockApiDelete.mockResolvedValue({});
    await store.deleteAttachment("t1", "a1");
    expect(mockApiDelete).toHaveBeenCalledWith(
      "/task-templates/t1/attachments/a1",
    );
    expect(store.templates[0]!.attachments).toEqual([]);
    expect(store.currentTemplate?.attachments).toEqual([]);

    await store.addComment("missing", "ignored");
    await store.deleteComment("missing", "ignored");
    await store.deleteAttachment("missing", "ignored");
  });
});
