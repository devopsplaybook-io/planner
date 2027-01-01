// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { reactive } from "vue";

import AppToast from "./AppToast.vue";

const router = { push: vi.fn() };
const toasts = reactive<Record<string, unknown>[]>([]);
const dismissToast = vi.fn((id: string) => {
  const index = toasts.findIndex((toast) => toast.id === id);
  if (index >= 0) toasts.splice(index, 1);
});

vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useToasts", () => ({ toasts, dismissToast }));

beforeEach(() => {
  toasts.splice(0, toasts.length);
  dismissToast.mockClear();
  router.push.mockClear();
});

describe("AppToast navigation", () => {
  it("navigates to a safe in-app url and dismisses the toast", async () => {
    toasts.push({
      id: "t1",
      kind: "info",
      title: "New task",
      url: "/tasks/task-1",
    });
    const wrapper = mount(AppToast);
    await wrapper.find(".toast-body").trigger("click");
    expect(dismissToast).toHaveBeenCalledWith("t1");
    expect(router.push).toHaveBeenCalledWith("/tasks/task-1");
  });

  it.each([
    "javascript:alert(1)",
    "https://evil.example/phish",
    "//evil.example/tasks",
  ])("dismisses without navigating for unsafe url %s", async (url) => {
    toasts.push({ id: "t1", kind: "info", title: "Suspicious", url });
    const wrapper = mount(AppToast);
    await wrapper.find(".toast-body").trigger("click");
    expect(dismissToast).toHaveBeenCalledWith("t1");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("disables the body button when the toast has no url", () => {
    toasts.push({ id: "t1", kind: "info", title: "No link" });
    const wrapper = mount(AppToast);
    expect(wrapper.find(".toast-body").attributes("disabled")).toBeDefined();
    expect(wrapper.find(".toast-close").exists()).toBe(true);
  });
});
