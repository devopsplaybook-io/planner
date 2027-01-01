// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, reactive, ref } from "vue";
import TaskCard from "./TaskCard.vue";

let statusesStore: ReturnType<typeof makeStatusesStore>;
let projectsStore: ReturnType<typeof makeProjectsStore>;

function makeStatusesStore() {
  const store = reactive({
    catalog: [] as { name: string; color: string }[],
    colorFor: vi.fn((status: string) =>
      status === "Done" ? "#d1fae5" : "#1d4ed8",
    ),
  });
  return store;
}

function makeProjectsStore() {
  return reactive({
    projects: [{ id: "p1", name: "Home/Parents", archived: false }],
  });
}

beforeEach(() => {
  statusesStore = makeStatusesStore();
  projectsStore = makeProjectsStore();
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("useStatusesStore", () => statusesStore);
  vi.stubGlobal("useProjectsStore", () => projectsStore);
});

const task = {
  id: "task-1",
  projectId: "p1",
  title: "Write docs",
  status: "In Progress",
  priority: "high",
  dueDate: "2027-02-01",
  assignees: [{ userId: "u1" }, { userId: "u2" }],
  checklist: [
    { text: "one", done: true },
    { text: "two", done: false },
  ],
  labels: ["docs", "urgent"],
};

describe("TaskCard", () => {
  it("renders task details, labels and project name", () => {
    const wrapper = mount(TaskCard, { props: { task } });
    expect(wrapper.classes()).toEqual(
      expect.arrayContaining(["item-card", "task-card", "priority-high"]),
    );
    expect(wrapper.get(".task-title").text()).toBe("Write docs");
    expect(wrapper.get(".status-badge").text()).toBe("In Progress");
    expect(wrapper.get(".project-name").text()).toBe("Home / Parents");
    expect(wrapper.get(".due-date").text()).toContain("2027-02-01");
    expect(wrapper.get(".assignee-count").text()).toContain("2");
    expect(wrapper.get(".checklist-progress").text()).toContain("1/2");
    expect(wrapper.findAll(".label-tag").map((l) => l.text())).toEqual([
      "docs",
      "urgent",
    ]);
    expect(wrapper.find(".is-done").exists()).toBe(false);
  });

  it("applies status color with readable contrast", () => {
    const wrapper = mount(TaskCard, { props: { task } });
    expect(statusesStore.colorFor).toHaveBeenCalledWith("In Progress");
    const badge = wrapper.get(".status-badge").element as HTMLElement;
    expect(badge.style.background).toBe("rgb(29, 78, 216)");
    expect(badge.style.color).toBe("rgb(255, 255, 255)");

    const done = mount(TaskCard, {
      props: {
        task: {
          ...task,
          status: "Done",
          priority: "low",
          labels: [],
          dueDate: null,
          assignees: [],
          checklist: [],
          projectId: "missing",
        },
      },
    });
    expect(done.classes()).toContain("is-done");
    expect(done.classes()).toContain("priority-low");
    expect(done.find(".project-name").exists()).toBe(false);
    expect(done.find(".due-date").exists()).toBe(false);
    expect(done.find(".assignee-count").exists()).toBe(false);
    expect(done.find(".checklist-progress").exists()).toBe(false);
    expect(done.find("footer").exists()).toBe(false);
    expect((done.get(".status-badge").element as HTMLElement).style.color).toBe(
      "rgb(31, 41, 55)",
    );
  });

  it("emits click and drag events with dragging state", async () => {
    const wrapper = mount(TaskCard, { props: { task, draggable: true } });
    expect(wrapper.attributes("draggable")).toBe("true");
    await wrapper.trigger("click");
    expect(wrapper.emitted("click")?.[0]).toEqual([task]);

    const dataTransfer = {
      effectAllowed: "",
      setData: vi.fn(),
    };
    await wrapper.trigger("dragstart", { dataTransfer });
    expect(wrapper.classes()).toContain("is-dragging");
    expect(dataTransfer.effectAllowed).toBe("move");
    expect(dataTransfer.setData).toHaveBeenCalledWith("text/plain", "task-1");
    expect(wrapper.emitted("dragstart")?.[0]?.[1]).toEqual(task);

    await wrapper.trigger("dragend");
    expect(wrapper.classes()).not.toContain("is-dragging");
    expect(wrapper.emitted("dragend")?.[0]?.[1]).toEqual(task);
  });
});
