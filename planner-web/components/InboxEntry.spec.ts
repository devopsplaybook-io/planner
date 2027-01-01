// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";

import InboxEntry from "./InboxEntry.vue";

const store = {
  fetchDetail: vi.fn(),
  archive: vi.fn(),
  remove: vi.fn(),
};
const pushToast = vi.fn();

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("useInboxStore", () => store);
vi.stubGlobal("useToasts", () => ({ pushToast }));

const ConfirmDialogStub = defineComponent({
  name: "ConfirmDialog",
  props: {
    open: { type: Boolean, default: false },
    message: { type: String, default: "" },
  },
  emits: ["confirm", "cancel"],
  setup(props, { emit }) {
    return () =>
      props.open
        ? h("div", { class: "confirm-stub" }, [
            h("button", {
              class: "confirm-cancel",
              onClick: () => emit("cancel"),
            }),
            h("button", {
              class: "confirm-ok",
              onClick: () => emit("confirm"),
            }),
          ])
        : null;
  },
});

const item = {
  id: "job-1",
  source: "dictation",
  jobKind: "short",
  status: "done",
  stage: null,
  preview: "Buy milk",
  language: "en",
  audioDurationMs: 2000,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:01:00.000Z",
  archivedAt: null,
  convertedType: null,
  convertedTargetId: null,
  progress: { segmentsDone: 0, segmentsTotal: 0, percent: 0 },
  error: null,
};

function mountEntry(overrides = {}) {
  return mount(InboxEntry, {
    props: { item: { ...item, ...overrides } },
    global: {
      components: { ConfirmDialog: ConfirmDialogStub },
    },
  });
}

beforeEach(() => {
  store.fetchDetail.mockReset();
  store.archive.mockReset();
  store.remove.mockReset();
  pushToast.mockReset();
  vi.restoreAllMocks();
});

describe("InboxEntry delete confirmation", () => {
  it("asks for confirmation in the in-app dialog before deleting", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    store.remove.mockResolvedValue({});
    const wrapper = mountEntry();
    const deleteButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Delete"));
    expect(deleteButton).toBeTruthy();

    await deleteButton!.trigger("click");
    await flushPromises();
    expect(wrapper.find(".confirm-stub").exists()).toBe(true);
    expect(store.remove).not.toHaveBeenCalled();

    await wrapper.find(".confirm-cancel").trigger("click");
    await flushPromises();
    expect(store.remove).not.toHaveBeenCalled();

    await deleteButton!.trigger("click");
    await flushPromises();
    await wrapper.find(".confirm-ok").trigger("click");
    await flushPromises();
    expect(store.remove).toHaveBeenCalledWith("job-1");
    expect(pushToast).toHaveBeenCalledWith({
      kind: "success",
      title: "Recording deleted",
    });
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("shows an error toast when deletion fails", async () => {
    store.remove.mockResolvedValue({ error: "nope" });
    const wrapper = mountEntry();
    const deleteButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Delete"));
    await deleteButton!.trigger("click");
    await flushPromises();
    await wrapper.find(".confirm-ok").trigger("click");
    await flushPromises();
    expect(pushToast).toHaveBeenCalledWith({
      kind: "error",
      title: "Delete failed",
      message: "nope",
    });
  });

  it("does not open the delete dialog for a processing recording", async () => {
    const wrapper = mountEntry({ status: "processing" });
    const deleteButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Delete"));
    expect(deleteButton!.attributes("disabled")).toBeDefined();
    expect(wrapper.find(".confirm-stub").exists()).toBe(false);
  });
});
