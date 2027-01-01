// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import {
  computed,
  defineComponent,
  h,
  onMounted,
  ref,
  watch,
} from "vue";

import TasksPage from "./index.vue";

// The page relies on Nuxt auto-imports: bare identifiers resolve through
// globalThis at runtime, so stub them before mounting.
vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);

const tasksStore = {
  tasks: [] as { id: string; status: string; dateCreated: string }[],
  fetchAll: vi.fn(async () => undefined),
  update: vi.fn(),
};
const projectsStore = {
  selectedProjectFilter: "",
  projects: [] as { id: string; name?: string; statuses?: string[] }[],
  fetchAll: vi.fn(async () => undefined),
  setProjectFilter: vi.fn(),
  subtreeProjectIds: vi.fn((): string[] | undefined => undefined),
};
const statusesStore = {
  catalogNames: ["To Do"],
  fetchAll: vi.fn(async () => undefined),
  colorFor: vi.fn(() => "#123456"),
};
const labelsStore = {
  labels: [
    { name: "bug", count: 3 },
    { name: "ui", count: 1 },
  ],
  fetchAll: vi.fn(async () => undefined),
};
const router = { replace: vi.fn() };
const route = { path: "/tasks", query: {} as Record<string, unknown> };

vi.stubGlobal("useTasksStore", () => tasksStore);
vi.stubGlobal("useProjectsStore", () => projectsStore);
vi.stubGlobal("useStatusesStore", () => statusesStore);
vi.stubGlobal("useLabelsStore", () => labelsStore);
vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useDialogCloseRefresh", () => {});
vi.stubGlobal("useRegularRefresh", () => {});

const NullStub = defineComponent({ render: () => null });
const LabelFilterStub = defineComponent({
  name: "LabelFilter",
  props: {
    labels: { type: Array, default: () => [] },
    modelValue: { type: Array, default: () => [] },
  },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        { class: "label-filter-stub" },
        (props.labels as { name: string }[]).map((label) =>
          h(
            "button",
            {
              class: "label-stub",
              "data-name": label.name,
              onClick: () =>
                emit(
                  "update:modelValue",
                  props.modelValue.includes(label.name)
                    ? props.modelValue.filter((name) => name !== label.name)
                    : [...props.modelValue, label.name],
                ),
            },
            label.name,
          ),
        ),
      );
  },
});
const stubs = {
  ProjectSelect: NullStub,
  LabelFilter: LabelFilterStub,
  TaskCard: NullStub,
  TaskCreateDialog: NullStub,
};

beforeEach(() => {
  route.query = {};
  tasksStore.tasks = [];
  statusesStore.catalogNames = ["To Do"];
  tasksStore.fetchAll.mockClear();
  labelsStore.fetchAll.mockClear();
  router.replace.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("Tasks board label filter", () => {
  it("should load the labels and render the reusable label filter", async () => {
    const wrapper = mount(TasksPage, { global: { components: stubs } });
    await flushPromises();

    expect(labelsStore.fetchAll).toHaveBeenCalledTimes(1);
    const filter = wrapper.find(".label-filter-stub");
    expect(filter.exists()).toBe(true);
    expect(filter.findAll(".label-stub").map((tag) => tag.text())).toEqual([
      "bug",
      "ui",
    ]);
    // The header no longer renders a selected-labels chip editor
    expect(wrapper.find(".label-multi-select").exists()).toBe(false);

    const [, opts] = tasksStore.fetchAll.mock.calls[0] as unknown as [
      unknown,
      { labels?: string[] },
    ];
    expect(opts.labels).toEqual([]);
  });

  it("should restore the label filter from the ?labels= query", async () => {
    route.query = { labels: "bug,ui" };
    mount(TasksPage, { global: { components: stubs } });
    await flushPromises();

    const [, opts] = tasksStore.fetchAll.mock.calls[0] as unknown as [
      unknown,
      { labels?: string[] },
    ];
    expect(opts.labels).toEqual(["bug", "ui"]);
  });

  it("should update the URL and refetch tasks when a label is toggled", async () => {
    const wrapper = mount(TasksPage, { global: { components: stubs } });
    await flushPromises();

    await wrapper.find('.label-stub[data-name="bug"]').trigger("click");
    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({
      path: "/tasks",
      query: { labels: "bug" },
    });
    const [, opts] = tasksStore.fetchAll.mock.calls.at(-1) as unknown as [
      unknown,
      { labels?: string[] },
    ];
    expect(opts.labels).toEqual(["bug"]);
  });
});

describe("Tasks board grouping", () => {
  const TaskCardStub = defineComponent({
    name: "TaskCard",
    props: { task: { type: Object, required: true } },
    setup(props) {
      return () => h("div", { class: "task-card-stub" }, (props.task as { id: string }).id);
    },
  });

  it("renders each status column from a precomputed grouping with sorted tasks", async () => {
    statusesStore.catalogNames = ["To Do", "Done"];
    tasksStore.tasks = [
      {
        id: "old",
        status: "To Do",
        dateCreated: "2026-01-01T00:00:00Z",
      },
      {
        id: "new",
        status: "To Do",
        dateCreated: "2026-01-02T00:00:00Z",
      },
      {
        id: "dangling",
        status: "Archived-ish",
        dateCreated: "2026-01-03T00:00:00Z",
      },
    ];
    const wrapper = mount(TasksPage, {
      global: {
        components: { ...stubs, TaskCard: TaskCardStub },
      },
    });
    await flushPromises();

    const columns = wrapper.findAll(".kanban-column");
    expect(
      columns.map((column) => column.find(".column-header").text()),
    ).toEqual([
      expect.stringContaining("To Do"),
      expect.stringContaining("Done"),
      expect.stringContaining("Archived-ish"),
    ]);
    expect(columns[0]!.find(".column-count").text()).toBe("2");
    expect(columns[0]!.findAll(".task-card-stub").map((c) => c.text())).toEqual([
      "new",
      "old",
    ]);
    expect(columns[1]!.find(".column-count").text()).toBe("0");
    expect(columns[1]!.find(".empty-column").exists()).toBe(true);
    expect(columns[2]!.find(".column-count").text()).toBe("1");
  });

  it("restricts statuses to the selected project subtree and keeps dangling task statuses", async () => {
    projectsStore.selectedProjectFilter = "p1";
    projectsStore.projects = [
      { id: "p1", statuses: ["Done"] },
      { id: "p2", statuses: ["To Do"] },
    ] as never;
    projectsStore.subtreeProjectIds.mockReturnValue(["p1"]);
    statusesStore.catalogNames = ["To Do", "Done"];
    tasksStore.tasks = [
      { id: "t1", status: "To Do", dateCreated: "2026-01-02T00:00:00Z" },
    ];
    const wrapper = mount(TasksPage, {
      global: { components: { ...stubs, TaskCard: TaskCardStub } },
    });
    await flushPromises();
    const headers = wrapper
      .findAll(".column-header")
      .map((header) => header.text());
    expect(headers).toHaveLength(2);
    expect(headers[0]).toContain("Done");
    expect(headers[1]).toContain("To Do");
    projectsStore.selectedProjectFilter = "";
    projectsStore.projects = [];
    projectsStore.subtreeProjectIds.mockReturnValue(undefined);
  });
});
