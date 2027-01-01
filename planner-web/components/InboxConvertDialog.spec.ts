// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref } from "vue";
import InboxConvertDialog from "./InboxConvertDialog.vue";

const ProjectSelectStub = defineComponent({
  name: "ProjectSelect",
  props: { modelValue: { type: String, default: "" }, allLabel: { type: String, default: "" } },
  emits: ["update:modelValue"],
  setup(_props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "project-select-stub",
          type: "button",
          onClick: () => emit("update:modelValue", "p1"),
        },
        "choose project",
      );
  },
});

const item = {
  id: "in-1",
  preview: "Call the plumber about the leak",
};

let inboxStore: {
  fetchDetail: ReturnType<typeof vi.fn>;
  convert: ReturnType<typeof vi.fn>;
};
let tasksStore: {
  tasks: { id: string; title: string; projectId: string }[];
  fetchAll: ReturnType<typeof vi.fn>;
};
let pushToast: ReturnType<typeof vi.fn>;

function mountDialog() {
  return mount(InboxConvertDialog, {
    props: { item },
    global: {
      stubs: {
        ProjectSelect: ProjectSelectStub,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("onMounted", onMounted);
  inboxStore = {
    fetchDetail: vi.fn().mockResolvedValue({
      result: {
        polishedText: "Line one\nLine two",
        rawTranscript: "raw",
      },
    }),
    convert: vi.fn().mockResolvedValue({ targetId: "t-new" }),
  };
  tasksStore = {
    tasks: [
      { id: "t2", title: "Buy milk", projectId: "p2" },
      { id: "t1", title: "Call plumber", projectId: "p1" },
    ],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  };
  pushToast = vi.fn();
  vi.stubGlobal("useInboxStore", () => inboxStore);
  vi.stubGlobal("useTasksStore", () => tasksStore);
  vi.stubGlobal("useToasts", () => ({ pushToast }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("InboxConvertDialog", () => {
  it("loads the transcript, previews it and shows loading first", async () => {
    let resolveDetail: (value: unknown) => void = () => {};
    inboxStore.fetchDetail.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDetail = resolve;
        }),
    );
    const wrapper = mountDialog();
    expect(wrapper.get(".hint").text()).toContain("Loading the transcript");
    expect(wrapper.get(".preview").text()).toBe(item.preview);

    resolveDetail({
      result: { polishedText: "Line one\nLine two", rawTranscript: "" },
    });
    await flushPromises();
    expect(inboxStore.fetchDetail).toHaveBeenCalledWith("in-1");
    expect(tasksStore.fetchAll).toHaveBeenCalled();
    expect(wrapper.find('input[type="text"]').exists()).toBe(true);
    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe(
      "Line one",
    );
    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "Line one\nLine two",
    );
  });

  it("converts to a task with the chosen project and emits events", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    const convert = () =>
      wrapper
        .findAll(".actions button")
        .find((b) => b.text().includes("Convert"))!;
    expect(convert().attributes("disabled")).toBeDefined();
    expect(wrapper.find(".project-select-stub").exists()).toBe(true);

    await wrapper.get(".project-select-stub").trigger("click");
    expect(convert().attributes("disabled")).toBeUndefined();

    await convert().trigger("click");
    await flushPromises();
    expect(inboxStore.convert).toHaveBeenCalledWith("in-1", {
      target: "task",
      text: "Line one\nLine two",
      title: "Line one",
      projectId: "p1",
    });
    expect(pushToast).toHaveBeenCalledWith({
      kind: "success",
      title: "Converted to task",
      message: undefined,
    });
    expect(wrapper.emitted("converted")?.[0]).toEqual([
      { target: "task", targetId: "t-new" },
    ]);
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("switches targets, filters/sorts task options and converts to a comment", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper
      .findAll(".target")
      .find((b) => b.text().includes("Comment"))!
      .trigger("click");
    expect(wrapper.find(".project-select-stub").exists()).toBe(false);
    expect(wrapper.find('input[type="text"]').exists()).toBe(false);
    const options = wrapper.findAll("select option").map((o) => o.text());
    expect(options).toEqual(["Choose a task", "Buy milk", "Call plumber"]);

    await wrapper.get("select").setValue("t2");
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Convert"))!
      .trigger("click");
    await flushPromises();
    expect(inboxStore.convert).toHaveBeenCalledWith("in-1", {
      target: "comment",
      text: "Line one\nLine two",
      title: "Line one",
      taskId: "t2",
    });
    expect(pushToast).toHaveBeenCalledWith({
      kind: "success",
      title: "Converted to comment",
      message: "The task was updated.",
    });

    await wrapper
      .findAll(".target")
      .find((b) => b.text().includes("Checklist"))!
      .trigger("click");
    expect(wrapper.get(".hint").text()).toContain(
      "Each line becomes a checklist item",
    );
  });

  it("filters tasks by selected project and shows conversion errors", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.get(".project-select-stub").trigger("click");

    await wrapper
      .findAll(".target")
      .find((b) => b.text().includes("Checklist"))!
      .trigger("click");
    const options = wrapper.findAll("select option").map((o) => o.text());
    expect(options).toEqual(["Choose a task", "Call plumber"]);

    await wrapper.get("select").setValue("t1");
    inboxStore.convert.mockResolvedValueOnce({ error: "Cannot convert" });
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Convert"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get("p.error").text()).toBe("Cannot convert");
    expect(wrapper.emitted("converted")).toBeUndefined();
    expect(wrapper.emitted("close")).toBeUndefined();
  });

  it("closes from the close button and backdrop click", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.get('button[aria-label="Close convert dialog"]').trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
    await wrapper.get(".actions .btn-secondary").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(2);
  });
});
