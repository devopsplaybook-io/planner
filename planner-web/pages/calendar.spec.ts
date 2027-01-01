// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, onMounted, ref } from "vue";

import CalendarPage from "./calendar.vue";

// The page relies on Nuxt auto-imports: bare identifiers resolve through
// globalThis at runtime, so stub them before mounting.
vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("onMounted", onMounted);

const pushToast = vi.fn();
vi.stubGlobal("useToasts", () => ({ pushToast }));

const tasksStore = {
  tasks: [] as Record<string, unknown>[],
  fetchAll: vi.fn().mockResolvedValue(undefined),
  update: vi.fn().mockResolvedValue(undefined),
};
const projectsStore = {
  selectedProjectFilter: "",
  fetchAll: vi.fn().mockResolvedValue(undefined),
  setProjectFilter: vi.fn(),
  subtreeProjectIds: vi.fn().mockReturnValue(undefined),
};
const statusesStore = {
  fetchAll: vi.fn().mockResolvedValue(undefined),
  colorFor: vi.fn().mockReturnValue("#3b82f6"),
};
const router = { replace: vi.fn() };
const route = { path: "/calendar", query: {} };
vi.stubGlobal("useTasksStore", () => tasksStore);
vi.stubGlobal("useProjectsStore", () => projectsStore);
vi.stubGlobal("useStatusesStore", () => statusesStore);
vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useDialogCloseRefresh", () => {});
vi.stubGlobal("useRegularRefresh", () => {});

const NullStub = defineComponent({ render: () => null });
const stubs = {
  ProjectSelect: NullStub,
  TaskCreateDialog: NullStub,
};

async function mountCalendar() {
  const wrapper = mount(CalendarPage, { global: { components: stubs } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  // Only the Date is faked so flushPromises keeps working
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 12));
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  tasksStore.tasks = [];
  pushToast.mockReset();
});

describe("Calendar task grouping", () => {
  it("places tasks in their due-date buckets preserving task order", async () => {
    tasksStore.tasks = [
      { id: "a", title: "First", status: "Todo", dueDate: "2026-12-10" },
      { id: "b", title: "Second", status: "Todo", dueDate: "2026-12-10" },
      { id: "c", title: "Other day", status: "Todo", dueDate: "2026-12-12" },
      { id: "d", title: "No due date", status: "Todo", dueDate: null },
    ];
    const wrapper = await mountCalendar();
    const dayCells = wrapper.findAll(".calendar-day");
    const day10 = dayCells.find(
      (day) => day.find(".day-number").text() === "10" && !day.classes().includes("other-month"),
    );
    expect(day10).toBeTruthy();
    expect(day10!.findAll(".day-task").map((t) => t.text())).toEqual([
      "First",
      "Second",
    ]);
    const day12 = dayCells.find(
      (day) => day.find(".day-number").text() === "12" && !day.classes().includes("other-month"),
    );
    expect(day12!.findAll(".day-task").map((t) => t.text())).toEqual([
      "Other day",
    ]);
  });

  it("reuses the cached grouping for each day cell instead of filtering per cell", async () => {
    let dueDateReads = 0;
    const task = {
      id: "a",
      title: "First",
      status: "Todo",
      get dueDate() {
        dueDateReads += 1;
        return "2026-12-10";
      },
    };
    tasksStore.tasks = [task];
    const wrapper = await mountCalendar();
    // Rendering 42 day cells must read the due date once per task, not once
    // per cell (the map is computed once from the task list)
    expect(dueDateReads).toBeLessThanOrEqual(2);
    expect(wrapper.findAll(".day-task")).toHaveLength(1);
  });
});

describe("Calendar month navigation", () => {
  it("should render accessible previous and next month controls", async () => {
    const wrapper = await mountCalendar();
    const buttons = wrapper.findAll(".month-nav button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.attributes("type")).toBe("button");
    }
    expect(buttons[0]!.attributes("aria-label")).toBe("Previous month");
    expect(buttons[1]!.attributes("aria-label")).toBe("Next month");
  });

  it("should navigate across months and year boundaries", async () => {
    const wrapper = await mountCalendar();
    expect(wrapper.find(".month-nav h2").text()).toBe("December 2026");
    const buttons = wrapper.findAll(".month-nav button");
    const prev = buttons[0]!;
    const next = buttons[1]!;
    await next.trigger("click");
    expect(wrapper.find(".month-nav h2").text()).toBe("January 2027");
    await prev.trigger("click");
    await prev.trigger("click");
    expect(wrapper.find(".month-nav h2").text()).toBe("November 2026");
  });
});

describe("Calendar task rescheduling", () => {
  it("shows an error toast instead of alert when rescheduling fails", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    tasksStore.tasks = [
      {
        id: "task-1",
        title: "Write report",
        status: "Todo",
        priority: "medium",
        dueDate: "2026-12-10",
        labels: [],
        assignees: [],
      },
    ];
    tasksStore.update.mockRejectedValue({ response: { data: { error: "nope" } } });
    const wrapper = await mountCalendar();
    const taskEl = wrapper.find(".day-task");
    expect(taskEl.exists()).toBe(true);
    await taskEl.trigger("dragstart", {
      dataTransfer: { effectAllowed: "", setData: vi.fn() },
    });
    const targetDay = wrapper
      .findAll(".calendar-day")
      .find((day) => day.find(".day-number").text() === "20");
    expect(targetDay).toBeTruthy();
    await targetDay!.trigger("drop");
    await flushPromises();

    expect(tasksStore.update).toHaveBeenCalledWith("task-1", {
      dueDate: "2026-12-20",
    });
    expect(pushToast).toHaveBeenCalledWith({
      kind: "error",
      title: "Failed to reschedule task",
      message: "nope",
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
