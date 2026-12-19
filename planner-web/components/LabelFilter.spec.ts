// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import LabelFilter from "./LabelFilter.vue";

const labels = [
  { name: "agent:running", count: 2 },
  { name: "homework", count: 4 },
  { name: "bug", count: 4 },
];

describe("LabelFilter", () => {
  it("should render nothing when there is no label and no selection", () => {
    const wrapper = mount(LabelFilter, {
      props: { labels: [], modelValue: [] },
    });
    expect(wrapper.find(".label-filter").exists()).toBe(false);
    // No empty wrapper or heading left behind to take up vertical space
    expect(wrapper.text()).toBe("");
  });

  it("should not render a heading above the label chips", () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: [] },
    });
    expect(wrapper.find("h2").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Tags");
  });

  it("should list labels by usage then name with their counts", () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: [] },
    });
    const chips = wrapper.findAll(".label-filter-tag");
    expect(chips.map((chip) => chip.text().split(/\s+/)[0])).toEqual([
      "bug",
      "homework",
      "agent:running",
    ]);
    expect(
      chips.map((chip) => chip.find(".label-filter-count").text()),
    ).toEqual(["4", "4", "2"]);
  });

  it("should add a label to the filter when clicked", async () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: ["bug"] },
    });
    await wrapper.findAll(".label-filter-tag")[1]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]?.[0]).toEqual([
      "bug",
      "homework",
    ]);
  });

  it("should remove an active label from the filter when clicked", async () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: ["bug", "homework"] },
    });
    await wrapper.findAll(".label-filter-tag")[0]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]?.[0]).toEqual([
      "homework",
    ]);
  });

  it("should highlight active labels and expose their pressed state", () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: ["homework"] },
    });
    const chips = wrapper.findAll(".label-filter-tag");
    expect(chips[1]!.classes()).toContain("is-active");
    expect(chips[1]!.attributes("aria-pressed")).toBe("true");
    expect(chips[0]!.classes()).not.toContain("is-active");
    expect(chips[0]!.attributes("aria-pressed")).toBe("false");
  });

  it("should keep selected labels missing from the label list toggleable", async () => {
    const wrapper = mount(LabelFilter, {
      props: { labels, modelValue: ["shared-only"] },
    });
    const chips = wrapper.findAll(".label-filter-tag");
    expect(chips.map((chip) => chip.text().split(/\s+/)[0])).toEqual([
      "bug",
      "homework",
      "agent:running",
      "shared-only",
    ]);
    const extra = chips[3]!;
    expect(extra.classes()).toContain("is-active");
    expect(extra.find(".label-filter-count").exists()).toBe(false);
    await extra.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]?.[0]).toEqual([]);
  });
});
