// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import AdminStatusesTab from "./AdminStatusesTab.vue";

const PickerStub = defineComponent({
  name: "StatusColorPicker",
  props: { modelValue: { type: String, default: "" } },
  emits: ["update:modelValue", "select"],
  setup(_props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "picker-stub",
          onClick: () => {
            emit("update:modelValue", "#123456");
            emit("select", "#123456");
          },
        },
        "pick",
      );
  },
});

let statusesStore: {
  catalog: { name: string; color: string }[];
  fetchAll: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
};

function mountTab() {
  return mount(AdminStatusesTab, {
    global: {
      stubs: {
        Loading: true,
        StatusColorPicker: PickerStub,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("onMounted", onMounted);
  statusesStore = {
    catalog: [
      { name: "Todo", color: "#6b7280" },
      { name: "Doing", color: "#3b82f6" },
      { name: "Done", color: "#22c55e" },
    ],
    fetchAll: vi.fn().mockResolvedValue(undefined),
    save: vi.fn(async (statuses: { name: string; color: string }[]) => statuses),
  };
  vi.stubGlobal("useStatusesStore", () => statusesStore);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AdminStatusesTab", () => {
  it("loads statuses, locks Done and adds/removes statuses", async () => {
    const wrapper = mountTab();
    await flushPromises();
    const rows = wrapper.findAll(".status-row");
    expect(rows.map((r) => r.find(".status-name").text())).toEqual([
      "Todo",
      "Doing",
      "Done",
    ]);
    const doneRow = rows[2]!;
    expect(doneRow.classes()).toContain("is-done-row");
    expect(doneRow.attributes("draggable")).toBe("false");
    expect(doneRow.find(".done-lock").text()).toContain("Mandatory");
    expect(doneRow.find(".remove-status-btn").exists()).toBe(false);

    const input = wrapper.get('.add-status-row input');
    await input.setValue("Doing");
    await wrapper.get(".add-status-row button").trigger("click");
    expect(wrapper.find(".status-error").text()).toContain(
      "This status already exists.",
    );

    await input.setValue("  Blocked  ");
    await wrapper.get(".add-status-row button").trigger("click");
    expect(wrapper.findAll(".status-name").map((el) => el.text())).toEqual([
      "Todo",
      "Doing",
      "Blocked",
      "Done",
    ]);
    expect((input.element as HTMLInputElement).value).toBe("");

    await wrapper
      .findAll(".status-row")[1]!
      .get(".remove-status-btn")
      .trigger("click");
    expect(wrapper.findAll(".status-name").map((el) => el.text())).toEqual([
      "Todo",
      "Blocked",
      "Done",
    ]);
  });

  it("reorders via drag and drop except onto Done", async () => {
    const wrapper = mountTab();
    await flushPromises();
    const rows = wrapper.findAll(".status-row");

    await rows[0]!.trigger("dragstart", { dataTransfer: { effectAllowed: "" } });
    await rows[1]!.trigger("drop");
    expect(wrapper.findAll(".status-name").map((el) => el.text())).toEqual([
      "Doing",
      "Todo",
      "Done",
    ]);

    const after = wrapper.findAll(".status-row");
    await after[0]!.trigger("dragstart", { dataTransfer: { effectAllowed: "" } });
    await after[2]!.trigger("drop");
    expect(wrapper.findAll(".status-name").map((el) => el.text())).toEqual([
      "Doing",
      "Todo",
      "Done",
    ]);
  });

  it("toggles the color picker and updates the status color", async () => {
    const wrapper = mountTab();
    await flushPromises();
    expect(wrapper.find(".status-picker-row").exists()).toBe(false);

    await wrapper.get('[aria-label="Choose color for Todo"]').trigger("click");
    expect(wrapper.find(".status-picker-row").exists()).toBe(true);

    await wrapper.get(".picker-stub").trigger("click");
    expect(wrapper.find(".status-picker-row").exists()).toBe(false);
    expect(
      wrapper.get('[aria-label="Choose color for Todo"]').attributes("style"),
    ).toContain("rgb(18, 52, 86)");

    await wrapper.get('.save-statuses-btn').trigger("click");
    await flushPromises();
    expect(statusesStore.save).toHaveBeenCalledWith([
      { name: "Todo", color: "#123456" },
      { name: "Doing", color: "#3b82f6" },
      { name: "Done", color: "#22c55e" },
    ]);
    expect(wrapper.find(".status-success").text()).toContain(
      "Statuses saved",
    );
  });

  it("validates the minimum status count, appends missing Done and shows save errors", async () => {
    statusesStore.catalog = [{ name: "Todo", color: "#6b7280" }];
    let wrapper = mountTab();
    await flushPromises();
    await wrapper.get(".save-statuses-btn").trigger("click");
    await flushPromises();
    expect(statusesStore.save).toHaveBeenCalledWith([
      { name: "Todo", color: "#6b7280" },
      { name: "Done", color: "#6b7280" },
    ]);
    wrapper.unmount();

    statusesStore.catalog = [
      { name: "Todo", color: "#6b7280" },
      { name: "Done", color: "#22c55e" },
    ];
    wrapper = mountTab();
    await flushPromises();
    await wrapper.get(".remove-status-btn").trigger("click");
    await wrapper.get(".save-statuses-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find(".status-error").text()).toContain(
      'At least one status besides "Done" is required.',
    );

    statusesStore.save.mockRejectedValueOnce({
      response: { data: { error: "Server rejects" } },
    });
    wrapper.unmount();
    wrapper = mountTab();
    await flushPromises();
    await wrapper.get(".save-statuses-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find(".status-error").text()).toContain("Server rejects");
  });
});
