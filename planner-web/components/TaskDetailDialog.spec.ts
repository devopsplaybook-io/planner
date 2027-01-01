// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import {
  computed,
  defineComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import api from "../utils/api";
import TaskDetailDialog from "./TaskDetailDialog.vue";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockGet = api.get as unknown as ReturnType<typeof vi.fn>;

// Nuxt auto-imports InlineDictationButton; its own spec covers the control
const InlineDictationButtonStub = defineComponent({
  name: "InlineDictationButton",
  props: {
    target: { type: [Object, Function], default: null },
    ariaLabel: { type: String, default: "" },
    disabled: { type: Boolean, default: false },
    showButton: { type: Boolean, default: true },
    projectId: { type: String, default: null },
  },
  render: () => null,
});

// The dialog relies on Nuxt auto-imports: bare identifiers resolve through
// globalThis at runtime, so stub them again before each mount.
function installAutoImportStubs() {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("nextTick", nextTick);
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("onUnmounted", onUnmounted);
  vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
  vi.stubGlobal("useModalDialog", () => ref(null));
  vi.stubGlobal("useRoute", () => ({ fullPath: "/", path: "/", query: {} }));
  vi.stubGlobal("useRouter", () => ({ replace: vi.fn(), push: vi.fn() }));
  vi.stubGlobal("useOverflowCollapse", () => ({
    expanded: ref(false),
    overflowing: ref(false),
    setContentEl: () => {},
    toggle: () => {},
    reset: () => {},
  }));
  vi.stubGlobal("useSectionState", () => ({
    isSectionOpen: () => false,
    onSectionToggle: () => {},
    forceSectionOpen: () => {},
    reset: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("useTasksStore", () => tasksStore);
  vi.stubGlobal(
    "useProjectsStore",
    () =>
      reactive({
        projects: [],
        defaultProject: { id: "p1", archived: false },
        activeProjects: [{ id: "p1", archived: false }],
        fetchAll: vi.fn().mockResolvedValue(undefined),
      }),
  );
  vi.stubGlobal(
    "useStatusesStore",
    () =>
      reactive({
        catalog: [],
        fetchAll: vi.fn().mockResolvedValue(undefined),
        colorFor: vi.fn().mockReturnValue("#000000"),
      }),
  );
  vi.stubGlobal(
    "useLabelsStore",
    () => reactive({ labels: [], fetchAll: vi.fn().mockResolvedValue([]) }),
  );
  vi.stubGlobal(
    "useAuthStore",
    () =>
      reactive({
        isAuthenticated: true,
        currentUser: { id: "u1", name: "User" },
        isAdmin: false,
      }),
  );
  vi.stubGlobal("useRecommendationStore", () => recommendationStore);
  vi.stubGlobal("useDictationStore", () => reactive({ language: "auto" }));
}

const task = {
  id: "task-1",
  projectId: "p1",
  title: "Task",
  description: "",
  status: "To Do",
  priority: "medium",
  dueDate: null,
  assignees: [] as { userId: string; name?: string }[],
  labels: [],
  dependencies: [],
  checklist: [],
  comments: [],
  attachments: [
    {
      id: "att-voice",
      taskId: "task-1",
      fileName: "voice-message.webm",
      fileSize: 12,
    },
    { id: "att-pdf", taskId: "task-1", fileName: "doc.pdf", fileSize: 12 },
  ],
};

let tasksStore: ReturnType<typeof makeTasksStore>;
let recommendationStore: Record<string, unknown>;

function makeTasksStore() {
  const store = reactive({
    currentTask: null as typeof task | null,
    tasks: [] as (typeof task)[],
    fetchById: vi.fn(async (_id: string) => {
      store.currentTask = task;
    }),
    clearCurrentTask: vi.fn(() => {
      store.currentTask = null;
    }),
    update: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(),
    setStatus: vi.fn(),
    setPriority: vi.fn(),
    setDueDate: vi.fn(),
    setAssignees: vi.fn(),
    setLabels: vi.fn(),
    setDependencies: vi.fn(),
    addComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
    uploadAttachment: vi.fn(),
    deleteAttachment: vi.fn(),
  });
  return store;
}

function mountDialog() {
  return mount(TaskDetailDialog, {
    props: { taskId: "task-1" },
    global: {
      stubs: {
        ProjectSelect: true,
        LabelMultiSelect: true,
        UserMultiSelect: true,
        CommentComposer: true,
        AttachmentFullscreenViewer: true,
        InlineDictationButton: InlineDictationButtonStub,
      },
    },
  });
}

beforeEach(() => {
  installAutoImportStubs();
  tasksStore = makeTasksStore();
  recommendationStore = {
    config: {},
    isImproveEnabled: true,
    isDictationEnabled: true,
    isDictationSttConfigured: true,
    dictationInlineJobs: true,
    dictationLanguages: ["auto", "en", "fr"],
    fetchConfig: vi.fn().mockResolvedValue(undefined),
  };
  mockGet.mockImplementation((url: string) => {
    if (url.includes("attachments")) {
      return Promise.resolve({ data: new Blob(["x"]) });
    }
    return Promise.resolve({ data: {} });
  });
  Object.assign(URL, {
    createObjectURL: vi.fn(() => "blob:preview"),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TaskDetailDialog editing and races", () => {
  it("validates the edited title before saving", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();

    const input = wrapper.find(".edit-section input[type=text]");
    await input.setValue("   ");
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();

    expect(tasksStore.update).not.toHaveBeenCalled();
    expect(wrapper.find(".dialog-error").text()).toContain("Title is required");
    expect(input.attributes("aria-invalid")).toBe("true");

    expect(wrapper.find('button[aria-label="Save"]').exists()).toBe(true);
    expect(wrapper.find(".edit-section input[type=text]").exists()).toBe(true);

    await input.setValue("x".repeat(201));
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();
    expect(tasksStore.update).not.toHaveBeenCalled();
    expect(wrapper.find(".dialog-error").text()).toContain(
      "Title must be at most 200 characters",
    );
    expect(wrapper.find('button[aria-label="Save"]').exists()).toBe(true);
  });

  it("saves title and assignees in a single update call with a trimmed title", async () => {
    tasksStore.currentTask = {
      ...task,
      assignees: [{ userId: "u1", name: "User" }],
    };
    tasksStore.fetchById.mockImplementation(async (_id: string) => {
      tasksStore.currentTask = {
        ...task,
        assignees: [{ userId: "u1", name: "User" }],
      };
    });
    tasksStore.update.mockResolvedValue(undefined);
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();

    await wrapper
      .find(".edit-section input[type=text]")
      .setValue("  Renamed task  ");
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();

    expect(tasksStore.update).toHaveBeenCalledTimes(1);
    expect(tasksStore.update).toHaveBeenCalledWith("task-1", {
      title: "Renamed task",
      description: "",
      priority: "medium",
      dueDate: null,
      projectId: "p1",
      assignees: ["u1"],
    });
    expect(tasksStore.setAssignees).not.toHaveBeenCalled();
    expect(tasksStore.fetchById).toHaveBeenCalledWith("task-1");
    expect(wrapper.emitted("updated")).toHaveLength(1);
  });

  it("ignores a stale save that resolves after switching tasks", async () => {
    let resolveUpdate: () => void = () => {};
    tasksStore.update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    tasksStore.fetchById.mockImplementation(async (id: string) => {
      tasksStore.currentTask = {
        ...task,
        id,
        title: id === "task-2" ? "Second" : "First",
      };
    });
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();
    await wrapper
      .find(".edit-section input[type=text]")
      .setValue("Changed");
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();
    expect(tasksStore.update).toHaveBeenCalledTimes(1);

    await wrapper.setProps({ taskId: "task-2" });
    await flushPromises();
    expect(wrapper.text()).toContain("Second");

    tasksStore.fetchById.mockClear();
    resolveUpdate();
    await flushPromises();

    // The stale continuation must not refetch task-1 or emit for task-2
    expect(tasksStore.fetchById).not.toHaveBeenCalled();
    expect(wrapper.emitted("updated")).toBeUndefined();
    expect(wrapper.text()).toContain("Second");
  });

  it("shows the second task when switching while the first fetch is pending", async () => {
    let resolveFirst: () => void = () => {};
    tasksStore.fetchById.mockImplementation((id: string) => {
      if (id === "task-1") {
        return new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
      }
      tasksStore.currentTask = { ...task, id, title: "Second" };
      return Promise.resolve();
    });
    const wrapper = mountDialog();
    await flushPromises();
    expect(wrapper.find(".loading-indicator").exists()).toBe(true);

    await wrapper.setProps({ taskId: "task-2" });
    await flushPromises();
    expect(wrapper.text()).toContain("Second");
    expect(tasksStore.clearCurrentTask).toHaveBeenCalled();

    resolveFirst();
    await flushPromises();
    expect(wrapper.text()).toContain("Second");
    expect(wrapper.text()).not.toContain("First");
    expect(wrapper.find(".loading-indicator").exists()).toBe(false);
  });

  it("ignores a stale status update after switching tasks", async () => {
    let resolveUpdate: () => void = () => {};
    tasksStore.update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    tasksStore.fetchById.mockImplementation(async (id: string) => {
      tasksStore.currentTask = {
        ...task,
        id,
        title: id === "task-2" ? "Second" : "First",
      };
    });
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find("select").setValue("Done");
    await flushPromises();
    expect(tasksStore.update).toHaveBeenCalledWith("task-1", {
      status: "Done",
    });

    await wrapper.setProps({ taskId: "task-2" });
    await flushPromises();
    resolveUpdate();
    await flushPromises();

    expect(wrapper.emitted("updated")).toBeUndefined();
    expect(wrapper.text()).toContain("Second");
    expect(wrapper.find(".dialog-error").exists()).toBe(false);
  });

  it("clears the current task and loading state when the task id is cleared", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.setProps({ taskId: null as unknown as string });
    await flushPromises();
    expect(tasksStore.clearCurrentTask).toHaveBeenCalled();
    expect(wrapper.find(".loading-indicator").exists()).toBe(false);
  });

  it("cleans up timers, observers and object URLs on unmount", async () => {
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    let urlCount = 0;
    const createObjectURL = vi.fn(() => `blob:preview-${++urlCount}`);
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const disconnect = vi.fn();
    const unobserve = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve = unobserve;
        disconnect = disconnect;
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private callback: (entries: { isIntersecting: boolean; target: Element }[]) => void;
        root = null;
        rootMargin = "";
        thresholds = [];
        constructor(
          callback: (entries: { isIntersecting: boolean; target: Element }[]) => void,
        ) {
          this.callback = callback;
        }
        observe(element: Element) {
          this.callback([{ isIntersecting: true, target: element }]);
        }
        unobserve = unobserve;
        disconnect = disconnect;
        takeRecords() {
          return [];
        }
      },
    );
    const wrapper = mountDialog();
    await flushPromises();
    const created = createObjectURL.mock.results.map((result) => result.value);
    expect(created.length).toBeGreaterThan(0);
    revokeObjectURL.mockClear();
    expect(() => wrapper.unmount()).not.toThrow();
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledTimes(created.length);
    for (const url of created) {
      expect(revokeObjectURL).toHaveBeenCalledWith(url);
    }
  });
});

describe("TaskDetailDialog inline dictation", () => {
  it("should offer a microphone on the editable title and description", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();

    const buttons = wrapper.findAllComponents(InlineDictationButtonStub);
    expect(buttons.map((button) => button.props("ariaLabel"))).toEqual([
      "Dictate task title",
      "Dictate task description",
    ]);
    expect(buttons.map((button) => button.props("projectId"))).toEqual([
      "p1",
      "p1",
    ]);
  });
});
