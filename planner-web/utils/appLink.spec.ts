// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sanitizeAppPath } from "./appLink";

describe("sanitizeAppPath", () => {
  it("returns same-origin relative paths with query and hash", () => {
    expect(sanitizeAppPath("/tasks/task-1?taskId=1#comments")).toBe(
      "/tasks/task-1?taskId=1#comments",
    );
    expect(sanitizeAppPath("/inbox")).toBe("/inbox");
  });

  it("resolves dot segments into a safe path", () => {
    expect(sanitizeAppPath("/tasks/../inbox")).toBe("/inbox");
  });

  it.each([
    ["javascript:alert(1)"],
    ["https://evil.example/tasks"],
    ["http://localhost/tasks"],
    ["//evil.example/tasks"],
    ["/\\evil.example/tasks"],
    ["/tasks\n/evil"],
    ["/tasks\u0000"],
    [""],
    ["   "],
    ["relative/path"],
    [null],
    [undefined],
    [42],
  ])("rejects unsafe value %j", (value) => {
    expect(sanitizeAppPath(value)).toBeNull();
  });
});
