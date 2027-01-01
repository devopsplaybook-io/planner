// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, onUnmounted, ref, watch } from "vue";

import IndexPage from "./index.vue";

// The page relies on Nuxt auto-imports: bare identifiers resolve through
// globalThis at runtime, so stub them before mounting.
vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onUnmounted", onUnmounted);

const dashboard = {
  overdue: [],
  upcoming: [],
  noDate: [],
  recentlyDone: [
    {
      id: "done-1",
      projectId: "p1",
      title: "Finished task",
      status: "Done",
      priority: "medium",
      labels: [],
    },
  ],
};

const tasksStore = {
  tasks: [],
  fetchAll: vi.fn(),
  fetchDashboard: vi.fn(async () => dashboard),
};
const projectsStore = {
  selectedProjectFilter: "",
  fetchAll: vi.fn(async () => undefined),
  setProjectFilter: vi.fn(),
  subtreeProjectIds: vi.fn(() => undefined),
};
const statusesStore = {
  fetchAll: vi.fn(async () => undefined),
};
const labelsStore = {
  labels: [] as { name: string; count: number }[],
  fetchAll: vi.fn(async () => undefined),
};
interface RecommendationStub {
  generatedAt: string;
  analysis: string;
  recommendations: string;
  tasks: { id: string; title: string; status: string; priority: string }[];
}

const recommendationStore = {
  isLlmEnabled: false,
  loading: false,
  generating: false,
  hasRecommendation: false,
  regenerationError: "",
  recommendation: null as RecommendationStub | null,
  fetchConfig: vi.fn(async () => undefined),
  fetchRecommendation: vi.fn(),
  regenerateRecommendation: vi.fn(async () => ({})),
  cancelRegeneration: vi.fn(),
  dismissRegenerationError: vi.fn(),
};
const router = { replace: vi.fn() };
const route = { path: "/", query: {} };

vi.stubGlobal("useTasksStore", () => tasksStore);
vi.stubGlobal("useProjectsStore", () => projectsStore);
vi.stubGlobal("useStatusesStore", () => statusesStore);
vi.stubGlobal("useLabelsStore", () => labelsStore);
vi.stubGlobal("useRecommendationStore", () => recommendationStore);
vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useDialogCloseRefresh", () => {});
vi.stubGlobal("useRegularRefresh", () => {});

const NullStub = defineComponent({ render: () => null });
const TaskCardStub = defineComponent({
  props: { task: { type: Object, required: true } },
  setup(props) {
    return () =>
      h("div", { class: "task-card" }, (props.task as { title: string }).title);
  },
});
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
  TaskCard: TaskCardStub,
  TaskCreateDialog: NullStub,
};

beforeEach(() => {
  route.query = {};
  recommendationStore.isLlmEnabled = false;
  recommendationStore.regenerationError = "";
  recommendationStore.cancelRegeneration.mockClear();
  recommendationStore.dismissRegenerationError.mockClear();
  tasksStore.fetchDashboard.mockClear();
  tasksStore.fetchAll.mockClear();
  router.replace.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("Dashboard recently done", () => {
  it("should render the server recentlyDone payload without fetching the full task list", async () => {
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    // One bounded dashboard request; no /tasks full-list fetch
    expect(tasksStore.fetchDashboard).toHaveBeenCalledTimes(1);
    expect(tasksStore.fetchAll).not.toHaveBeenCalled();

    // Recently Done renders the rows returned by the server
    expect(wrapper.text()).toContain("Recently Done");
    expect(wrapper.text()).toContain("Finished task");
    expect(wrapper.text()).toContain("5 most recent");
  });
});

describe("Dashboard recommendation task links", () => {
  const title = "Fix $& $' $` $$";

  beforeEach(() => {
    recommendationStore.isLlmEnabled = true;
    recommendationStore.hasRecommendation = true;
    recommendationStore.loading = false;
    recommendationStore.recommendation = {
      generatedAt: "2026-12-02T00:00:00.000Z",
      analysis: "See task-1 now.",
      recommendations: "",
      tasks: [
        {
          id: "task-1",
          title,
          status: "To Do",
          priority: "medium",
        },
      ],
    };
  });

  afterEach(() => {
    recommendationStore.isLlmEnabled = false;
    recommendationStore.hasRecommendation = false;
    recommendationStore.recommendation = null;
  });

  it("should keep $ patterns in a task title literal and link it once", async () => {
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    const link = wrapper.find("a.task-badge");
    expect(link.exists()).toBe(true);
    expect(link.text()).toBe(title);
    expect(link.attributes("href")).toBe("/tasks/task-1");

    // The surrounding text must appear exactly once: a string replacement
    // would let $' duplicate the suffix and $& inject the matched id.
    const text = wrapper.text();
    expect(text.split("See").length - 1).toBe(1);
    expect(text.split("now.").length - 1).toBe(1);
  });
});

describe("Dashboard label filter", () => {
  beforeEach(() => {
    labelsStore.labels = [
      { name: "bug", count: 3 },
      { name: "ui", count: 1 },
    ];
  });

  afterEach(() => {
    labelsStore.labels = [];
  });

  it("should render the reusable label filter and request without labels by default", async () => {
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    const filter = wrapper.find(".label-filter-stub");
    expect(filter.exists()).toBe(true);
    expect(filter.findAll(".label-stub").map((tag) => tag.text())).toEqual([
      "bug",
      "ui",
    ]);
    // No separate selected-labels chip editor box
    expect(wrapper.find(".label-multi-select").exists()).toBe(false);
    expect(tasksStore.fetchDashboard).toHaveBeenCalledWith({});
  });

  it("should restore the label filter from the ?labels= query", async () => {
    route.query = { labels: "bug,ui" };
    mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    expect(tasksStore.fetchDashboard).toHaveBeenCalledWith({
      labels: "bug,ui",
    });
  });

  it("should update the URL and refetch the dashboard when a label is toggled", async () => {
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    await wrapper.find('.label-stub[data-name="bug"]').trigger("click");
    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({
      path: "/",
      query: { labels: "bug" },
    });
    expect(tasksStore.fetchDashboard).toHaveBeenLastCalledWith({
      labels: "bug",
    });
  });
});

describe("Dashboard recommendation errors", () => {
  it("renders a dismissible regeneration error banner", async () => {
    recommendationStore.isLlmEnabled = true;
    recommendationStore.regenerationError = "Timed out waiting for recommendations";
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();

    const banner = wrapper.find(".dialog-error");
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain("Timed out waiting for recommendations");

    await wrapper.find(".dialog-error-dismiss").trigger("click");
    expect(recommendationStore.dismissRegenerationError).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("cancels an in-flight regeneration when leaving the page", async () => {
    const wrapper = mount(IndexPage, { global: { components: stubs } });
    await flushPromises();
    wrapper.unmount();
    expect(recommendationStore.cancelRegeneration).toHaveBeenCalledTimes(1);
  });
});
