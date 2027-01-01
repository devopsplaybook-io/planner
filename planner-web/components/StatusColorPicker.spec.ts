// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import StatusColorPicker from "./StatusColorPicker.vue";

describe("StatusColorPicker", () => {
  it("renders the palette and marks the current color as selected", () => {
    const wrapper = mount(StatusColorPicker, {
      props: { modelValue: "#ef4444" },
    });
    const swatches = wrapper.findAll("button.swatch");
    expect(swatches).toHaveLength(30);
    expect(wrapper.get('button[aria-label="Color #ef4444"]').classes()).toContain(
      "is-selected",
    );
    expect(wrapper.findAll(".is-selected")).toHaveLength(1);
  });

  it("emits update:modelValue and select when a swatch is chosen", async () => {
    const wrapper = mount(StatusColorPicker, {
      props: { modelValue: "#6b7280" },
    });
    await wrapper.get('button[aria-label="Color #22c55e"]').trigger("click");
    expect(wrapper.emitted("update:modelValue")).toEqual([["#22c55e"]]);
    expect(wrapper.emitted("select")).toEqual([["#22c55e"]]);
  });
});
