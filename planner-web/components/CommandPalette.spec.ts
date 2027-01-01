// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import CommandPalette from "./CommandPalette.vue";

vi.mock("@vueuse/core", () => ({
  watchDebounced: (source: import("vue").Ref, callback: () => void) => watch(source, callback),
}));

let commandPaletteStore: ReturnType<typeof makePaletteStore>;
let router: { push: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn> };
let tasksStore: ReturnType<typeof makeTasksStore>;
let notesStore: ReturnType<typeof makeNotesStore>;
let projectsStore: ReturnType<typeof makeProjectsStore>;
let authStore: { isAuthenticated: boolean };

function makePaletteStore() {
  const store = reactive({
    open: false,
    openPalette: vi.fn(() => {
      store.open = true;
    }),
    closePalette: vi.fn(() => {
      store.open = false;
    }),
  });
  return store;
}

function makeTasksStore() {
  return {
    searchTasks: vi.fn().mockResolvedValue([]),
  };
}

function makeNotesStore() {
  return {
    searchNotes: vi.fn().mockResolvedValue([]),
  };
}

function makeProjectsStore() {
  return {
    projects: [] as { id: string; name: string }[],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  };
}

function installAutoImportStubs() {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("nextTick", nextTick);
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("onUnmounted", onUnmounted);
  vi.stubGlobal("useModalDialog", () => ref(null));
  vi.stubGlobal("useRouter", () => router);
  vi.stubGlobal("useRoute", () => ({ path: "/tasks", query: { projectId: "p1" } }));
  vi.stubGlobal("useCommandPaletteStore", () => commandPaletteStore);
  vi.stubGlobal("useAuthStore", () => authStore);
  vi.stubGlobal("useTasksStore", () => tasksStore);
  vi.stubGlobal("useNotesStore", () => notesStore);
  vi.stubGlobal("useProjectsStore", () => projectsStore);
}

function mountPalette() {
  return mount(CommandPalette, {
    global: {
      stubs: {
        teleport: true,
      },
    },
  });
}

beforeEach(() => {
  commandPaletteStore = makePaletteStore();
  router = { push: vi.fn(), replace: vi.fn() };
  tasksStore = makeTasksStore();
  notesStore = makeNotesStore();
  projectsStore = makeProjectsStore();
  authStore = { isAuthenticated: true };
  Element.prototype.scrollIntoView = vi.fn();
  installAutoImportStubs();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CommandPalette", () => {
  it("renders quick actions and activates New task with Enter", async () => {
    const wrapper = mountPalette();
    await wrapper.setProps({});
    commandPaletteStore.open = true;
    await flushPromises();

    const titles = wrapper
      .findAll(".palette-list li[role=option] .palette-row-title")
      .map((el) => el.text());
    expect(titles).toContain("New task");
    expect(titles).toContain("New note");
    expect(titles).toContain("Settings");

    const input = wrapper.get(".palette-input");
    await input.trigger("keydown", { key: "ArrowDown" });
    expect(wrapper.findAll("li[role=option]")[1]!.classes()).toContain("selected");
    await input.trigger("keydown", { key: "ArrowUp" });
    expect(wrapper.findAll("li[role=option]")[0]!.classes()).toContain("selected");

    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(commandPaletteStore.closePalette).toHaveBeenCalled();
    expect(wrapper.emitted("new-task")).toHaveLength(1);
  });

  it("navigates views from quick actions and emits new-note", async () => {
    const wrapper = mountPalette();
    commandPaletteStore.open = true;
    await flushPromises();

    const rows = wrapper.findAll("li[role=option]");
    await rows[1]!.trigger("click");
    expect(wrapper.emitted("new-note")).toHaveLength(1);

    commandPaletteStore.open = true;
    await flushPromises();
    const settings = wrapper
      .findAll("li[role=option]")
      .find((row) => row.text().includes("Settings"))!;
    await settings.trigger("click");
    expect(router.push).toHaveBeenCalledWith("/settings");
  });

  it("searches tasks and notes, shows hints and opens a note in the current view", async () => {
    projectsStore.projects = [
      { id: "p1", name: "Work" },
      { id: "p2", name: "Work/Home" },
    ];
    tasksStore.searchTasks.mockResolvedValue([
      { id: "t1", title: "Budget task", projectId: "p1", status: "To Do" },
    ]);
    notesStore.searchNotes.mockResolvedValue([
      { id: "n1", title: "Budget notes", projectId: "p2" },
    ]);

    const wrapper = mountPalette();
    commandPaletteStore.open = true;
    await flushPromises();

    await wrapper.get(".palette-input").setValue("budget");
    await flushPromises();

    expect(tasksStore.searchTasks).toHaveBeenCalledWith({ q: "budget" });
    expect(notesStore.searchNotes).toHaveBeenCalledWith({ q: "budget" });

    const groups = wrapper.findAll(".palette-group").map((el) => el.text());
    expect(groups).toEqual(["Tasks", "Notes"]);
    const taskRow = wrapper
      .findAll("li[role=option]")
      .find((row) => row.text().includes("Budget task"))!;
    expect(taskRow.text()).toContain("Work · To Do");
    const noteRow = wrapper
      .findAll("li[role=option]")
      .find((row) => row.text().includes("Budget notes"))!;

    await noteRow.trigger("click");
    expect(router.replace).toHaveBeenCalledWith({
      path: "/tasks",
      query: { projectId: "p1", noteId: "n1" },
    });
  });

  it("shows empty/searching states and clears results for an empty query", async () => {
    let resolveTasks: (value: unknown[]) => void = () => {};
    let resolveNotes: (value: unknown[]) => void = () => {};
    tasksStore.searchTasks.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTasks = resolve;
        }),
    );
    notesStore.searchNotes.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveNotes = resolve;
        }),
    );

    const wrapper = mountPalette();
    commandPaletteStore.open = true;
    await flushPromises();
    await wrapper.get(".palette-input").setValue("nothing");
    await flushPromises();

    expect(wrapper.find(".palette-empty").text()).toContain("Searching…");
    resolveTasks([]);
    resolveNotes([]);
    await flushPromises();
    expect(wrapper.find(".palette-empty").text()).toContain("No matches");

    await wrapper.get(".palette-input").setValue("  ");
    await flushPromises();
    expect(wrapper.findAll("li[role=option]").length).toBeGreaterThan(0);
    expect(wrapper.find(".palette-empty").exists()).toBe(false);
  });

  it("ignores stale search responses and keeps previous results on failure", async () => {
    let resolveOld: (value: unknown[]) => void = () => {};
    tasksStore.searchTasks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    notesStore.searchNotes.mockResolvedValueOnce([]);

    const wrapper = mountPalette();
    commandPaletteStore.open = true;
    await flushPromises();
    const input = wrapper.get(".palette-input");
    await input.setValue("old");
    await flushPromises();

    tasksStore.searchTasks.mockResolvedValueOnce([
      { id: "t2", title: "Fresh task", projectId: "p1", status: "" },
    ]);
    notesStore.searchNotes.mockResolvedValueOnce([]);
    await input.setValue("fresh");
    await flushPromises();
    expect(wrapper.text()).toContain("Fresh task");

    resolveOld([{ id: "t1", title: "Old task", projectId: "p1", status: "" }]);
    await flushPromises();
    expect(wrapper.text()).toContain("Fresh task");
    expect(wrapper.text()).not.toContain("Old task");

    tasksStore.searchTasks.mockRejectedValueOnce(new Error("offline"));
    notesStore.searchNotes.mockRejectedValueOnce(new Error("offline"));
    await input.setValue("fails");
    await flushPromises();
    expect(wrapper.text()).not.toContain("Fresh task");
    expect(wrapper.text()).not.toContain("Old task");
    expect(wrapper.text()).toContain("No matches");
  });

  it("toggles with Ctrl/Cmd+K only for authenticated users", async () => {
    const wrapper = mountPalette();
    await flushPromises();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true }),
    );
    expect(commandPaletteStore.openPalette).toHaveBeenCalledTimes(1);
    expect(commandPaletteStore.open).toBe(true);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true }),
    );
    expect(commandPaletteStore.closePalette).toHaveBeenCalledTimes(1);
    expect(commandPaletteStore.open).toBe(false);

    // Modified combos and unauthenticated users are ignored
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "K", ctrlKey: true, shiftKey: true }),
    );
    authStore.isAuthenticated = false;
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true }),
    );
    expect(commandPaletteStore.openPalette).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("fetches projects on open, resets state and closes from the dialog", async () => {
    projectsStore.projects = [];
    projectsStore.fetchAll.mockImplementation(async () => {
      projectsStore.projects = [{ id: "p1", name: "Work" }];
    });
    const wrapper = mountPalette();
    commandPaletteStore.open = true;
    await flushPromises();
    expect(projectsStore.fetchAll).toHaveBeenCalledTimes(1);

    await wrapper.get(".palette-input").setValue("anything");
    await flushPromises();

    commandPaletteStore.open = false;
    await flushPromises();
    commandPaletteStore.open = true;
    await flushPromises();
    expect((wrapper.get(".palette-input").element as HTMLInputElement).value).toBe("");
    expect(projectsStore.fetchAll).toHaveBeenCalledTimes(1);

    await wrapper.get('button.close-btn').trigger("click");
    expect(commandPaletteStore.closePalette).toHaveBeenCalled();
  });
});
