// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";
import TaskTemplatesTab from "./TaskTemplatesTab.vue";

const ProjectSelectStub = defineComponent({
  name: "ProjectSelect",
  props: { modelValue: { type: String, default: "" } },
  emits: ["update:modelValue"],
  setup(_props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "project-select-stub",
          onClick: () => emit("update:modelValue", "p1"),
        },
        "filter",
      );
  },
});

const TemplateCardStub = defineComponent({
  name: "TemplateCard",
  props: { template: { type: Object, required: true } },
  emits: ["click"],
  setup(props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "template-card-stub",
          onClick: () => emit("click", props.template),
        },
        props.template.title,
      );
  },
});

const DialogStub = defineComponent({
  name: "TaskTemplateDialog",
  props: { open: { type: Boolean, default: false }, templateId: { type: String, default: null } },
  emits: ["close", "saved", "deleted"],
  setup(props) {
    return () =>
      h("div", {
        class: "dialog-stub",
        "data-open": String(props.open),
        "data-template": props.templateId ?? "",
      });
  },
});

let templatesStore: {
  templates: {
    id: string;
    title: string;
    projectId: string;
    priority: string;
    labels: string[];
    checklist: unknown[];
    assignees: unknown[];
    automation: Record<string, unknown>;
  }[];
  fetchAll: ReturnType<typeof vi.fn>;
};
let projectsStore: { projects: { id: string; name: string }[]; fetchAll: ReturnType<typeof vi.fn> };

function mountTab() {
  return mount(TaskTemplatesTab, {
    global: {
      stubs: {
        Loading: true,
        ProjectSelect: ProjectSelectStub,
        TemplateCard: TemplateCardStub,
        TaskTemplateDialog: DialogStub,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("onMounted", onMounted);
  templatesStore = {
    templates: [
      {
        id: "t1",
        title: "Weekly review",
        projectId: "p1",
        priority: "medium",
        labels: [],
        checklist: [],
        assignees: [],
        automation: {},
      },
      {
        id: "t2",
        title: "Monthly report",
        projectId: "p1",
        priority: "low",
        labels: [],
        checklist: [],
        assignees: [],
        automation: {},
      },
    ],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  };
  projectsStore = {
    projects: [{ id: "p1", name: "Work" }],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal("useTaskTemplatesStore", () => templatesStore);
  vi.stubGlobal("useProjectsStore", () => projectsStore);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TaskTemplatesTab", () => {
  it("loads and groups templates by project, opening a template for editing", async () => {
    const wrapper = mountTab();
    await flushPromises();

    expect(projectsStore.fetchAll).toHaveBeenCalled();
    expect(templatesStore.fetchAll).toHaveBeenCalledWith({
      projectId: undefined,
      q: undefined,
    });
    expect(wrapper.get(".project-header").text()).toBe("Work");
    const cards = wrapper.findAll(".template-card-stub");
    expect(cards.map((c) => c.text())).toEqual(["Monthly report", "Weekly review"]);

    await cards[1]!.trigger("click");
    const dialog = wrapper.get(".dialog-stub");
    expect(dialog.attributes("data-open")).toBe("true");
    expect(dialog.attributes("data-template")).toBe("t1");

    await wrapper.get(".new-template-btn").trigger("click");
    expect(wrapper.get(".dialog-stub").attributes("data-template")).toBe("");
  });

  it("shows empty and error states", async () => {
    templatesStore.fetchAll.mockRejectedValueOnce(new Error("offline"));
    let wrapper = mountTab();
    await flushPromises();
    expect(wrapper.get(".templates-error").text()).toContain(
      "Failed to load the task templates.",
    );
    wrapper.unmount();

    templatesStore.templates = [];
    wrapper = mountTab();
    await flushPromises();
    expect(wrapper.get(".templates-empty").text()).toContain("No templates yet.");

    wrapper.unmount();
  });

  it("reloads on project filter and debounced search", async () => {
    vi.useFakeTimers();
    const wrapper = mountTab();
    await flushPromises();
    expect(templatesStore.fetchAll).toHaveBeenCalledTimes(1);

    await wrapper.get(".project-select-stub").trigger("click");
    await flushPromises();
    expect(templatesStore.fetchAll).toHaveBeenLastCalledWith({
      projectId: "p1",
      q: undefined,
    });

    await wrapper.get('input[type="search"]').setValue("week");
    expect(templatesStore.fetchAll).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(299);
    await flushPromises();
    expect(templatesStore.fetchAll).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    await flushPromises();
    expect(templatesStore.fetchAll).toHaveBeenLastCalledWith({
      projectId: "p1",
      q: "week",
    });
  });
});
