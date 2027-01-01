// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, onUnmounted, ref } from "vue";
import { useOverflowCollapse } from "./useOverflowCollapse";

let observers: FakeResizeObserver[] = [];

class FakeResizeObserver {
  callback: ResizeObserverCallback;
  observed: Element[] = [];
  disconnected = false;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }
  observe(target: Element) {
    this.observed.push(target);
  }
  unobserve(target: Element) {
    this.observed = this.observed.filter((el) => el !== target);
  }
  disconnect() {
    this.disconnected = true;
    this.observed = [];
  }
}

function makeContentElement(scrollHeight: number) {
  const el = document.createElement("div");
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });
  return el;
}

let collapse: ReturnType<typeof useOverflowCollapse>;
let wrapper: ReturnType<typeof mount>;

beforeEach(() => {
  observers = [];
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("onUnmounted", onUnmounted);
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal(
    "getComputedStyle",
    vi.fn(() => ({ fontSize: "16px" }) as CSSStyleDeclaration),
  );
  const Host = defineComponent({
    setup() {
      collapse = useOverflowCollapse(10);
      return () => h("div");
    },
  });
  wrapper = mount(Host);
});

afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
});

describe("useOverflowCollapse", () => {
  it("starts collapsed and not overflowing", () => {
    expect(collapse.expanded.value).toBe(false);
    expect(collapse.overflowing.value).toBe(false);
  });

  it("measures the element and detects overflow past the em cap", () => {
    const small = makeContentElement(100);
    collapse.setContentEl(small);
    expect(collapse.overflowing.value).toBe(false);
    expect(observers[0]!.observed).toEqual([small]);

    const large = makeContentElement(200);
    collapse.setContentEl(large);
    expect(collapse.overflowing.value).toBe(true);
    expect(observers[0]!.observed).toEqual([large]);

    // setting the same element again is a no-op
    collapse.setContentEl(large);
    expect(observers[0]!.observed).toEqual([large]);
  });

  it("toggles expansion and resets to collapsed with a fresh measurement", () => {
    const el = makeContentElement(200);
    collapse.setContentEl(el);
    collapse.toggle();
    expect(collapse.expanded.value).toBe(true);
    collapse.reset();
    expect(collapse.expanded.value).toBe(false);
    expect(collapse.overflowing.value).toBe(true);

    Object.defineProperty(el, "scrollHeight", { value: 100 });
    collapse.reset();
    expect(collapse.overflowing.value).toBe(false);
  });

  it("clears overflow when the element is removed and disconnects on unmount", () => {
    const el = makeContentElement(200);
    collapse.setContentEl(el);
    expect(collapse.overflowing.value).toBe(true);
    collapse.setContentEl(null);
    expect(collapse.overflowing.value).toBe(false);
    expect(observers[0]!.observed).toEqual([]);

    collapse.setContentEl(el);
    wrapper.unmount();
    expect(observers[0]!.disconnected).toBe(true);
  });

  it("respects a custom collapsed em cap", () => {
    const narrower = mount(
      defineComponent({
        setup() {
          const c = useOverflowCollapse(5);
          const el = makeContentElement(90);
          c.setContentEl(el);
          expect(c.overflowing.value).toBe(true);
          const fits = makeContentElement(70);
          c.setContentEl(fits);
          expect(c.overflowing.value).toBe(false);
          return () => h("div");
        },
      }),
    );
    narrower.unmount();
  });
});
