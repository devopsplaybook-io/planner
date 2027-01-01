import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useSectionState } from "./useSectionState";

const KEY = "planner.sectionState.testDialog";

function toggleEvent(open: boolean) {
  return { target: { open } } as unknown as Event;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("ref", ref);
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("useSectionState", () => {
  it("defaults a section to open when it has content and no stored preference", () => {
    const { isSectionOpen } = useSectionState(KEY);
    expect(isSectionOpen("comments", true)).toBe(true);
    expect(isSectionOpen("comments", false)).toBe(false);
  });

  it("lets a stored preference win over content defaults", () => {
    localStorage.setItem(KEY, JSON.stringify({ comments: false }));
    const { isSectionOpen } = useSectionState(KEY);
    expect(isSectionOpen("comments", true)).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ attachments: true }));
    const second = useSectionState(KEY);
    expect(second.isSectionOpen("attachments", false)).toBe(true);
  });

  it("persists only real user toggles", () => {
    const state = useSectionState(KEY);
    // Programmatic flip from content: new open state equals computed default
    state.onSectionToggle("comments", toggleEvent(false), false);
    expect(localStorage.getItem(KEY)).toBeNull();

    state.onSectionToggle("comments", toggleEvent(false), true);
    expect(JSON.parse(localStorage.getItem(KEY) || "{}")).toEqual({
      comments: false,
    });
    expect(state.isSectionOpen("comments", true)).toBe(false);

    state.onSectionToggle("comments", toggleEvent(true), true);
    expect(JSON.parse(localStorage.getItem(KEY) || "{}")).toEqual({
      comments: true,
    });
  });

  it("force-opens a section without persisting and drops the override when the user closes it", () => {
    const state = useSectionState(KEY);
    state.forceSectionOpen("comments");
    expect(state.isSectionOpen("comments", false)).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();

    state.onSectionToggle("comments", toggleEvent(false), true);
    expect(JSON.parse(localStorage.getItem(KEY) || "{}")).toEqual({
      comments: false,
    });
    expect(state.isSectionOpen("comments", true)).toBe(false);

    state.reset();
    expect(state.isSectionOpen("comments", true)).toBe(false);
  });

  it("clears forced overrides on reset", () => {
    const state = useSectionState(KEY);
    state.forceSectionOpen("comments");
    expect(state.isSectionOpen("comments", false)).toBe(true);
    state.reset();
    expect(state.isSectionOpen("comments", false)).toBe(false);
  });

  it("tolerates corrupt stored JSON", () => {
    localStorage.setItem(KEY, "{not json");
    const { isSectionOpen } = useSectionState(KEY);
    expect(isSectionOpen("comments", true)).toBe(true);
  });
});
