// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, nextTick, onBeforeUnmount, ref } from "vue";

import ProjectSelect from "./ProjectSelect.vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("nextTick", nextTick);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);

const projectsStore = {
  projects: [
    { id: "p1", name: "Work", archived: false },
    { id: "p2", name: "Work/Sub", archived: false },
    { id: "p3", name: "Home", archived: false },
  ],
};
vi.stubGlobal("useProjectsStore", () => projectsStore);

function mountSelect(props = {}) {
  return mount(ProjectSelect, {
    props: { modelValue: "", allLabel: "All projects", ...props },
    attachTo: document.body,
  });
}

let rect = { left: 100, right: 300, top: 50, bottom: 80, width: 200, height: 30 };
function setRect(next: Partial<typeof rect>) {
  rect = { ...rect, ...next };
}

beforeEach(() => {
  setRect({ left: 100, right: 300, top: 50, bottom: 80, width: 200, height: 30 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        ...rect,
        x: rect.left,
        y: rect.top,
        toJSON: () => rect,
      }) as DOMRect,
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("ProjectSelect", () => {
  it("should open on click and position the popover from the trigger rect", async () => {
    const wrapper = mountSelect();
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    const popover = wrapper.find(".project-select-popover");
    expect(popover.exists()).toBe(true);
    expect((popover.element as HTMLElement).style.position).toBe("fixed");
    expect((popover.element as HTMLElement).style.left).toBe("100px");
    expect((popover.element as HTMLElement).style.top).toBe("84px");
  });

  it("should reposition on scroll and resize without a requestAnimationFrame loop", async () => {
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const wrapper = mountSelect();
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    expect(raf).not.toHaveBeenCalled();

    setRect({ left: 10, right: 210 });
    window.dispatchEvent(new Event("scroll"));
    await flushPromises();
    expect((wrapper.find(".project-select-popover").element as HTMLElement).style.left).toBe(
      "10px",
    );

    setRect({ bottom: 120 });
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect((wrapper.find(".project-select-popover").element as HTMLElement).style.top).toBe(
      "124px",
    );
    expect(raf).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("should reposition through a ResizeObserver and animation events", async () => {
    let observerCallback: ResizeObserverCallback | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const dialogContainer = document.createElement("article");
    document.body.appendChild(dialogContainer);
    const wrapper = mount(ProjectSelect, {
      props: { modelValue: "", allLabel: "All projects" },
      attachTo: dialogContainer,
    });
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    expect(observe).toHaveBeenCalled();

    setRect({ left: 42 });
    observerCallback!([], {} as ResizeObserver);
    await flushPromises();
    expect((wrapper.find(".project-select-popover").element as HTMLElement).style.left).toBe(
      "42px",
    );

    setRect({ left: 25 });
    dialogContainer.dispatchEvent(new Event("animationend"));
    await flushPromises();
    expect((wrapper.find(".project-select-popover").element as HTMLElement).style.left).toBe(
      "25px",
    );

    wrapper.unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.stubGlobal("ref", ref);
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("nextTick", nextTick);
    vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
    vi.stubGlobal("useProjectsStore", () => projectsStore);
  });

  it("should flip left near the right viewport edge", async () => {
    setRect({ left: 800, right: 1000, width: 200 });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1000,
    });
    const wrapper = mountSelect();
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    const style = (wrapper.find(".project-select-popover").element as HTMLElement).style;
    expect(parseFloat(style.left)).toBeLessThanOrEqual(1000 - 8 - 200);
    wrapper.unmount();
  });

  it("should emit selection and close", async () => {
    const wrapper = mountSelect();
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    const items = wrapper.findAll(".tree-item");
    expect(items.length).toBeGreaterThan(0);
    await items[1]!.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.[0]?.[0]).toBe("p1");
    expect(wrapper.find(".project-select-popover").exists()).toBe(false);
    wrapper.unmount();
  });

  it("should support keyboard navigation and Escape", async () => {
    const wrapper = mountSelect();
    const trigger = wrapper.find(".project-select-trigger");
    await trigger.trigger("keydown", { key: "ArrowDown" });
    await flushPromises();
    expect(wrapper.find(".project-select-popover").exists()).toBe(true);

    const popover = wrapper.find(".project-select-popover");
    await popover.trigger("keydown", { key: "ArrowDown" });
    await popover.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("update:modelValue")?.[0]?.[0]).toBe("p1");

    await trigger.trigger("click");
    await flushPromises();
    await wrapper
      .find(".project-select-popover")
      .trigger("keydown", { key: "Escape" });
    expect(wrapper.find(".project-select-popover").exists()).toBe(false);
    wrapper.unmount();
  });

  it("should clean up listeners when unmounted while open", async () => {
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const wrapper = mountSelect();
    await wrapper.find(".project-select-trigger").trigger("click");
    await flushPromises();
    wrapper.unmount();
    expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
      { capture: true },
    );
  });
});
