// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import { useTasksStore } from "./tasks";

// vi.mock is hoisted above the imports by vitest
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

describe("tasks store list reads", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("should request only the board fields and keep the fetch filters", async () => {
    mockApiGet.mockResolvedValue({ data: [] });
    const store = useTasksStore();

    await store.fetchAll("proj-1", {
      projectIds: ["proj-1", "proj-2"],
      doneSince: "2026-10-01T00:00:00.000Z",
      labels: ["urgent", "ui"],
    });

    expect(mockApiGet).toHaveBeenCalledWith("/tasks", {
      params: {
        fields:
          "id,projectId,title,status,priority,dueDate,checklist,assignees,labels,dateCreated,dateUpdated",
        projectId: "proj-1",
        projectIds: "proj-1,proj-2",
        doneSince: "2026-10-01T00:00:00.000Z",
        labels: "urgent,ui",
      },
    });
  });

  it("should omit the labels param when the selection is empty", async () => {
    mockApiGet.mockResolvedValue({ data: [] });
    const store = useTasksStore();

    await store.fetchAll(undefined, { labels: [] });

    expect(mockApiGet).toHaveBeenCalledWith("/tasks", {
      params: {
        fields:
          "id,projectId,title,status,priority,dueDate,checklist,assignees,labels,dateCreated,dateUpdated",
      },
    });
  });

  it("should default the keys omitted by the list fieldsets", async () => {
    mockApiGet.mockResolvedValue({
      data: [
        {
          id: "task-1",
          projectId: "proj-1",
          title: "On the board",
          status: "To Do",
          priority: "medium",
          checklist: [],
          assignees: [],
          labels: [],
          dateCreated: "2026-10-01T00:00:00.000Z",
          dateUpdated: "2026-10-01T00:00:00.000Z",
        },
      ],
    });
    const store = useTasksStore();

    await store.fetchAll();

    const first = store.tasks[0]!;
    expect(first.description).toBe("");
    expect(first.comments).toEqual([]);
    expect(first.attachments).toEqual([]);
    // Commenting on a list task must not crash on the omitted collections
    mockApiPost.mockResolvedValue({
      data: { id: "comment-1", userId: "u-1", text: "hi", dateCreated: "x" },
    });
    await store.addComment("task-1", "hi");
    expect(first.comments).toHaveLength(1);
  });

  it("should keep server-provided values when a field is present", async () => {
    mockApiGet.mockResolvedValue({
      data: [
        {
          id: "task-1",
          description: "kept",
          comments: [{ id: "c-1" }],
          attachments: [{ id: "a-1" }],
        },
      ],
    });
    const store = useTasksStore();
    const results = await store.searchTasks({ q: "kept", labels: ["urgent"] });

    expect(mockApiGet).toHaveBeenCalledWith(
      "/tasks",
      expect.objectContaining({
        params: expect.objectContaining({ q: "kept", labels: "urgent" }),
      }),
    );
    const first = results[0]!;
    expect(first.description).toBe("kept");
    expect(first.comments).toEqual([{ id: "c-1" }]);
    expect(first.attachments).toEqual([{ id: "a-1" }]);
  });
});

describe("tasks store dependency updates", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("should post the dependency task ids to the replace endpoint", async () => {
    mockApiPost.mockResolvedValue({ data: {} });
    const store = useTasksStore();

    await store.setDependencies("task-1", ["task-2", "task-3"]);

    expect(mockApiPost).toHaveBeenCalledWith("/tasks/task-1/dependencies", {
      dependencies: ["task-2", "task-3"],
    });
  });
});

describe("tasks store attachment upload", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("should post the file as multipart and register the attachment", async () => {
    mockApiPost.mockResolvedValue({
      data: { id: "att-1", fileName: "voice-message.webm" },
    });
    const store = useTasksStore();
    const file = new File(["audio-bytes"], "voice-message.webm", {
      type: "audio/webm",
    });

    const attachment = await store.uploadAttachment("task-1", file);

    expect(attachment).toEqual({ id: "att-1", fileName: "voice-message.webm" });
    expect(mockApiPost).toHaveBeenCalledTimes(1);
    const [url, formData, config] = mockApiPost.mock.calls[0]!;
    expect(url).toBe("/tasks/task-1/attachments");
    expect(formData).toBeInstanceOf(FormData);
    expect(formData.get("file")).toBe(file);
    expect(config.params).toBeUndefined();
  });
});

describe("tasks store current task races", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("ignores a stale fetchById response after a newer request", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    mockApiGet
      .mockImplementationOnce(
        () => new Promise((resolve) => { resolveFirst = resolve; }),
      )
      .mockResolvedValueOnce({ data: { id: "task-2", title: "Second" } });
    const store = useTasksStore();

    const first = store.fetchById("task-1");
    const second = store.fetchById("task-2");
    await second;
    expect(store.currentTask).toEqual({ id: "task-2", title: "Second" });

    resolveFirst({ data: { id: "task-1", title: "First" } });
    await first;
    expect(store.currentTask).toEqual({ id: "task-2", title: "Second" });
  });

  it("clearCurrentTask invalidates an in-flight fetchById", async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    mockApiGet.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve; }),
    );
    const store = useTasksStore();

    const pending = store.fetchById("task-1");
    store.clearCurrentTask();
    expect(store.currentTask).toBeNull();
    resolveFetch({ data: { id: "task-1", title: "Late" } });
    await pending;
    expect(store.currentTask).toBeNull();
  });

  it("clears the current task when it is removed", async () => {
    mockApiDelete.mockResolvedValue({});
    const store = useTasksStore();
    store.currentTask = { id: "task-1" } as never;
    store.tasks = [{ id: "task-1" } as never];
    await store.remove("task-1");
    expect(store.currentTask).toBeNull();
    expect(store.tasks).toEqual([]);
  });
});

describe("tasks store bulk update", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("sends assignees in one PUT and refreshes the cached task", async () => {
    const updated = {
      id: "task-1",
      title: "Renamed",
      assignees: [{ userId: "u1" }, { userId: "u2" }],
    };
    mockApiPut.mockResolvedValue({ data: updated });
    const store = useTasksStore();
    store.tasks = [{ id: "task-1", title: "Old" } as never];
    store.currentTask = { id: "task-1", title: "Old" } as never;

    const result = await store.update("task-1", {
      title: "Renamed",
      assignees: ["u1", "u2"],
    });

    expect(mockApiPut).toHaveBeenCalledWith("/tasks/task-1", {
      title: "Renamed",
      assignees: ["u1", "u2"],
    });
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(mockApiDelete).not.toHaveBeenCalled();
    expect(result).toEqual(updated);
    expect(store.tasks[0]).toEqual(updated);
    expect(store.currentTask).toEqual(updated);
  });
});
