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
  tasks: [],
  fetchAll: vi.fn(async () => undefined),
  update: vi.fn(),
};
const projectsStore = {
  selectedProjectFilter: "",
  projects: [],
  fetchAll: vi.fn(async () => undefined),
  setProjectFilter: vi.fn(),
  subtreeProjectIds: vi.fn(() => undefined),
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
const TagCloudStub = defineComponent({
  name: "TagCloud",
  props: {
    tags: { type: Array, default: () => [] },
    modelValue: { type: Array, default: () => [] },
    singleLine: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        {
          class: "tag-cloud-stub",
          "data-single-line": String(props.singleLine),
        },
        (props.tags as { name: string }[]).map((tag) =>
          h(
            "button",
            {
              class: "tag-stub",
              "data-name": tag.name,
              onClick: () =>
                emit(
                  "update:modelValue",
                  props.modelValue.includes(tag.name)
                    ? props.modelValue.filter((label) => label !== tag.name)
                    : [...props.modelValue, tag.name],
                ),
            },
            tag.name,
          ),
        ),
      );
  },
});
const stubs = {
  ProjectSelect: NullStub,
  LabelMultiSelect: NullStub,
  TagCloud: TagCloudStub,
  TaskCard: NullStub,
  TaskCreateDialog: NullStub,
};

beforeEach(() => {
  route.query = {};
  tasksStore.fetchAll.mockClear();
  labelsStore.fetchAll.mockClear();
  router.replace.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("Tasks board label filter", () => {
  it("should load the labels and render the tag cloud on a single line", async () => {
    const wrapper = mount(TasksPage, { global: { components: stubs } });
    await flushPromises();

    expect(labelsStore.fetchAll).toHaveBeenCalledTimes(1);
    const cloud = wrapper.find(".tag-cloud-stub");
    expect(cloud.exists()).toBe(true);
    expect(cloud.attributes("data-single-line")).toBe("true");
    expect(cloud.findAll(".tag-stub").map((tag) => tag.text())).toEqual([
      "bug",
      "ui",
    ]);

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

  it("should update the URL and refetch tasks when a tag is toggled", async () => {
    const wrapper = mount(TasksPage, { global: { components: stubs } });
    await flushPromises();

    await wrapper.find('.tag-stub[data-name="bug"]').trigger("click");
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
