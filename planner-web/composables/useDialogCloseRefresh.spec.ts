// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive, watch } from "vue";

import { useDialogCloseRefresh } from "./useDialogCloseRefresh";

const state = vi.hoisted(() => ({
  route: { query: {} as Record<string, string | undefined> },
}));

vi.mock("vue-router", () => ({
  useRoute: () => state.route,
}));

beforeEach(() => {
  state.route = reactive({ query: {} });
  vi.stubGlobal("watch", watch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDialogCloseRefresh", () => {
  it("refreshes when the watched param is removed", async () => {
    const refresh = vi.fn();
    state.route.query = { taskId: "task-1" };
    useDialogCloseRefresh("taskId", refresh);
    state.route.query = {};
    await Promise.resolve();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh when the param is set or replaced with another value", async () => {
    const refresh = vi.fn();
    state.route.query = {};
    useDialogCloseRefresh("taskId", refresh);
    state.route.query = { taskId: "task-1" };
    await Promise.resolve();
    state.route.query = { taskId: "task-2" };
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("ignores other query parameters", async () => {
    const refresh = vi.fn();
    state.route.query = { taskId: "task-1", commentId: "c1" };
    useDialogCloseRefresh("taskId", refresh);
    state.route.query = { taskId: "task-1" };
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    state.route.query = {};
    await Promise.resolve();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
