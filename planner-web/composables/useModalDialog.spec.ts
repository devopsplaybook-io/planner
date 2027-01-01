// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import {
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import { useModalDialog } from "./useModalDialog";

let dialogEl: ReturnType<typeof useModalDialog>;

function mountDialog(initialOpen = false) {
  const Host = defineComponent({
    props: { open: { type: Boolean, default: initialOpen } },
    setup(props) {
      dialogEl = useModalDialog(() => props.open);
      return () => h("dialog", { ref: dialogEl }, [h("article", "content")]);
    },
  });
  return mount(Host, { props: { open: initialOpen } });
}

function installNativeDialogStubs(element: HTMLDialogElement) {
  let open = false;
  Object.defineProperty(element, "open", {
    configurable: true,
    get: () => open,
    set: (value: boolean) => {
      open = value;
    },
  });
  const showModal = vi.fn(() => {
    open = true;
  });
  const close = vi.fn(() => {
    open = false;
    element.dispatchEvent(new Event("close"));
  });
  Object.assign(element, { showModal, close });
  return { showModal, close };
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("onUnmounted", onUnmounted);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useModalDialog", () => {
  it("opens with showModal when the state opens and closes with close when it closes", async () => {
    const wrapper = mountDialog(false);
    const element = wrapper.get("dialog").element as HTMLDialogElement;
    const { showModal, close } = installNativeDialogStubs(element);

    await wrapper.setProps({ open: true });
    await nextTick();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(element.open).toBe(true);

    await wrapper.setProps({ open: true });
    await nextTick();
    expect(showModal).toHaveBeenCalledTimes(1);

    await wrapper.setProps({ open: false });
    await nextTick();
    expect(close).toHaveBeenCalledTimes(1);
    expect(element.open).toBe(false);
  });

  it("opens immediately when mounted open", () => {
    const proto = HTMLDialogElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const original = proto.showModal;
    const showModal = vi.fn(function (this: { open: boolean }) {
      this.open = true;
    });
    Object.defineProperty(proto, "showModal", {
      configurable: true,
      writable: true,
      value: showModal,
    });
    try {
      const wrapper = mount(createOpenHost());
      const element = wrapper.get("dialog").element as HTMLDialogElement;
      expect(showModal).toHaveBeenCalledTimes(1);
      expect(element.open).toBe(true);
      wrapper.unmount();
    } finally {
      if (original === undefined) {
        delete proto.showModal;
      } else {
        proto.showModal = original;
      }
    }
  });

  it("closes when clicking the dialog backdrop but not its content", async () => {
    const wrapper = mountDialog(false);
    const element = wrapper.get("dialog").element as HTMLDialogElement;
    const { showModal, close } = installNativeDialogStubs(element);
    await wrapper.setProps({ open: true });
    await nextTick();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(element.open).toBe(true);

    await wrapper.get("article").trigger("click");
    expect(close).not.toHaveBeenCalled();
    await wrapper.get("dialog").trigger("click");
    expect(close).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("removes listeners on unmount", async () => {
    const wrapper = mountDialog(false);
    const element = wrapper.get("dialog").element as HTMLDialogElement;
    const { close } = installNativeDialogStubs(element);
    element.open = true;
    wrapper.unmount();
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(close).not.toHaveBeenCalled();
  });
});

function createOpenHost() {
  return defineComponent({
    setup() {
      const dialogRef = useModalDialog(() => true);
      return () => h("dialog", { ref: dialogRef }, [h("article", "content")]);
    },
  });
}
