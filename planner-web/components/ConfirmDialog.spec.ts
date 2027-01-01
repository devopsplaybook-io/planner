// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { ref } from "vue";

import ConfirmDialog from "./ConfirmDialog.vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("useModalDialog", () => ref(null));

function mountDialog(props = {}) {
  return mount(ConfirmDialog, {
    props: {
      open: true,
      title: "Delete item",
      message: "This cannot be undone.",
      confirmLabel: "Delete",
      ...props,
    },
  });
}

describe("ConfirmDialog", () => {
  it("renders the title, message and action labels", () => {
    const wrapper = mountDialog();
    expect(wrapper.find("h3").text()).toBe("Delete item");
    expect(wrapper.find("p").text()).toBe("This cannot be undone.");
    expect(wrapper.find("button.contrast").text()).toBe("Delete");
    expect(wrapper.find("button.secondary").text()).toBe("Cancel");
  });

  it("emits cancel on the Cancel button and on native close", async () => {
    const wrapper = mountDialog();
    await wrapper.find("button.secondary").trigger("click");
    expect(wrapper.emitted("cancel")).toHaveLength(1);

    await wrapper.find("dialog").trigger("close");
    expect(wrapper.emitted("cancel")).toHaveLength(2);
  });

  it("does not emit a second cancel for a close after the parent closed it", async () => {
    const wrapper = mountDialog();
    await wrapper.setProps({ open: false });
    await wrapper.find("dialog").trigger("close");
    expect(wrapper.emitted("cancel")).toBeUndefined();
  });

  it("emits confirm unless busy", async () => {
    const wrapper = mountDialog();
    const confirm = wrapper.find("button.contrast");
    await confirm.trigger("click");
    expect(wrapper.emitted("confirm")).toHaveLength(1);

    await wrapper.setProps({ busy: true });
    expect(confirm.attributes("disabled")).toBeDefined();
    expect(confirm.attributes("aria-busy")).toBe("true");
    await confirm.trigger("click");
    expect(wrapper.emitted("confirm")).toHaveLength(1);
  });
});
