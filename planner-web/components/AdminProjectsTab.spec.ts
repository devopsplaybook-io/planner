// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref } from "vue";
import AdminProjectsTab from "./AdminProjectsTab.vue";

const BranchStub = defineComponent({
  name: "ProjectTreeBranch",
  props: { node: { type: Object, required: true } },
  emits: ["open"],
  setup(props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "branch-stub",
          onClick: () => emit("open", props.node.project.id),
        },
        props.node.project.name,
      );
  },
});

let projectsStore: {
  projects: { id: string; name: string; archived: boolean }[];
  fetchAll: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  isNameTaken: ReturnType<typeof vi.fn>;
};
let router: { replace: ReturnType<typeof vi.fn> };

function mountTab() {
  return mount(AdminProjectsTab, {
    global: {
      stubs: {
        Loading: true,
        ProjectTreeBranch: BranchStub,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("useModalDialog", () => ref(null));
  vi.stubGlobal("useDialogCloseRefresh", () => {});
  router = { replace: vi.fn() };
  vi.stubGlobal("useRouter", () => router);
  vi.stubGlobal("useRoute", () => ({ path: "/settings", query: { tab: "projects" } }));
  projectsStore = {
    projects: [
      { id: "p1", name: "Work", archived: false },
      { id: "p2", name: "Work/Home", archived: false },
    ],
    fetchAll: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue({ id: "p3" }),
    isNameTaken: vi.fn((name: string) =>
      projectsStore.projects.some((p) => p.name === name),
    ),
  };
  vi.stubGlobal("useProjectsStore", () => projectsStore);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AdminProjectsTab", () => {
  it("loads projects into a tree and opens a project via the query param", async () => {
    const wrapper = mountTab();
    await flushPromises();
    expect(projectsStore.fetchAll).toHaveBeenCalled();
    const branches = wrapper.findAll(".branch-stub");
    expect(branches).toHaveLength(1);
    expect(branches[0]!.text()).toBe("Work");

    await branches[0]!.trigger("click");
    expect(router.replace).toHaveBeenCalledWith({
      path: "/settings",
      query: { tab: "projects", projectId: "p1" },
    });
  });

  it("normalizes the name, blocks conflicts and creates a project", async () => {
    const wrapper = mountTab();
    await flushPromises();
    await wrapper.get(".section-header button").trigger("click");

    const nameInput = wrapper.get('input[placeholder="Project name"]');
    await nameInput.setValue("  Work / Home ");
    expect(wrapper.get(".name-preview").text()).toContain("Work/Home");
    expect(wrapper.get(".name-conflict").text()).toContain("already exists");

    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(projectsStore.create).not.toHaveBeenCalled();

    await nameInput.setValue("  New / Sub ");
    expect(wrapper.find(".name-conflict").exists()).toBe(false);
    await wrapper
      .get('textarea[placeholder="Optional description"]')
      .setValue("Some desc");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(projectsStore.create).toHaveBeenCalledWith("New/Sub", "Some desc");
    expect((nameInput.element as HTMLInputElement).value).toBe("");
  });

  it("shows a dismissible inline error when creation fails", async () => {
    projectsStore.create.mockRejectedValue({
      response: { data: { error: "Name taken" } },
    });
    const wrapper = mountTab();
    await flushPromises();
    await wrapper.get(".section-header button").trigger("click");
    await wrapper.get('input[placeholder="Project name"]').setValue("Fresh");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get(".dialog-error").text()).toContain("Name taken");
    await wrapper.get(".dialog-error-dismiss").trigger("click");
    expect(wrapper.find(".dialog-error").exists()).toBe(false);
  });
});
