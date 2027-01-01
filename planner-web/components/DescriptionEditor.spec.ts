// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, nextTick, ref } from "vue";
import DescriptionEditor from "./DescriptionEditor.vue";

const InlineDictationButtonStub = defineComponent({
  name: "InlineDictationButton",
  props: {
    target: { type: [Object, Function], default: null },
    projectId: { type: String, default: null },
    ariaLabel: { type: String, default: "" },
  },
  render() {
    return null;
  },
});

let collapse: {
  expanded: ReturnType<typeof ref<boolean>>;
  overflowing: ReturnType<typeof ref<boolean>>;
  setContentEl: ReturnType<typeof vi.fn>;
  toggle: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  collapse = {
    expanded: ref(false),
    overflowing: ref(false),
    setContentEl: vi.fn(),
    toggle: vi.fn(() => {
      collapse.expanded.value = !collapse.expanded.value;
    }),
    reset: vi.fn(),
  };
  vi.stubGlobal("useOverflowCollapse", () => collapse);
});

function mountEditor(props = {}) {
  return mount(DescriptionEditor, {
    props,
    global: {
      components: { InlineDictationButton: InlineDictationButtonStub },
    },
  });
}

describe("DescriptionEditor", () => {
  it("renders sanitized markdown in view mode", () => {
    const wrapper = mountEditor({
      modelValue: "**Bold** text\n\n<script>alert('x')</script>",
      contentId: "desc-body",
    });
    const content = wrapper.get("#desc-body .markdown-body");
    expect(content.html()).toContain("<strong>Bold</strong>");
    expect(content.find("script").exists()).toBe(false);
  });

  it("shows the empty text when there is no description", () => {
    const wrapper = mountEditor({ modelValue: "" });
    expect(wrapper.get(".markdown-body").text()).toBe("No description");
    const custom = mountEditor({ modelValue: "   ", emptyText: "Nothing here" });
    expect(custom.get(".markdown-body").text()).toBe("Nothing here");
  });

  it("shows the expand toggle only when the content overflows", async () => {
    const wrapper = mountEditor({ contentId: "desc-body" });
    expect(wrapper.find("button.expand-btn").exists()).toBe(false);
    collapse.overflowing.value = true;
    await nextTick();
    const button = wrapper.get("button.expand-btn");
    expect(button.text()).toBe("Show more");
    expect(button.attributes("aria-expanded")).toBe("false");
    expect(button.attributes("aria-controls")).toBe("desc-body");
    await button.trigger("click");
    expect(collapse.toggle).toHaveBeenCalled();
    collapse.expanded.value = true;
    await nextTick();
    expect(wrapper.get("button.expand-btn").text()).toBe("Show less");
  });

  it("emits updates while editing and passes textarea attributes", async () => {
    const wrapper = mountEditor({
      modelValue: "initial",
      editing: true,
      rows: 5,
      placeholder: "Write it",
    });
    const textarea = wrapper.get("label textarea");
    expect(textarea.attributes("rows")).toBe("5");
    expect(textarea.attributes("placeholder")).toBe("Write it");
    await textarea.setValue("changed");
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual(["changed"]);
    const disabled = mountEditor({ editing: true, disabled: true });
    expect(disabled.get("label textarea").attributes("disabled")).toBeDefined();
  });

  it("renders the dictation control only when enabled", () => {
    const withDictation = mountEditor({
      editing: true,
      dictation: true,
      projectId: "p1",
      dictationAriaLabel: "Dictate note content",
    });
    const stub = withDictation.findComponent(InlineDictationButtonStub);
    expect(stub.exists()).toBe(true);
    expect(stub.props()).toMatchObject({
      projectId: "p1",
      ariaLabel: "Dictate note content",
    });

    const withoutDictation = mountEditor({ editing: true });
    expect(
      withoutDictation.findComponent(InlineDictationButtonStub).exists(),
    ).toBe(false);
  });

  it("omits the label wrapper when label is null", () => {
    const wrapper = mountEditor({ modelValue: "Body", label: null });
    expect(wrapper.find("label").exists()).toBe(false);
    expect(wrapper.get(".markdown-body").text()).toBe("Body");
  });

  it("resets collapse state when the record or edit mode changes", async () => {
    const wrapper = mountEditor({
      modelValue: "Body",
      editing: false,
      contentKey: "record-a",
    });
    expect(collapse.reset).not.toHaveBeenCalled();
    await wrapper.setProps({ contentKey: "record-b" });
    await nextTick();
    expect(collapse.reset).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ editing: true });
    await nextTick();
    expect(collapse.reset).toHaveBeenCalledTimes(2);
    await wrapper.setProps({ editing: false, modelValue: "Updated" });
    await nextTick();
    expect(collapse.reset).toHaveBeenCalledTimes(3);
  });
});
