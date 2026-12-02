import { describe, expect, it } from "vitest";
import { CANCEL_TASK_SUFFIX, buildCancelledTitle } from "./title";

describe("buildCancelledTitle", () => {
  it("should append the cancelled suffix to a normal title", () => {
    expect(buildCancelledTitle("Fix the bug")).toBe(
      `Fix the bug${CANCEL_TASK_SUFFIX}`,
    );
  });

  it("should return an already-cancelled title unchanged", () => {
    const title = `Fix the bug${CANCEL_TASK_SUFFIX}`;
    expect(buildCancelledTitle(title)).toBe(title);
  });

  it("should truncate the base so a 200-char title stays within 200", () => {
    const title = "x".repeat(200);
    const result = buildCancelledTitle(title);
    expect(result).toHaveLength(200);
    expect(result.endsWith(CANCEL_TASK_SUFFIX)).toBe(true);
  });

  it("should truncate an over-long already-cancelled title to 200", () => {
    const title = "x".repeat(250) + CANCEL_TASK_SUFFIX;
    const result = buildCancelledTitle(title);
    expect(result).toHaveLength(200);
    expect(result.endsWith(CANCEL_TASK_SUFFIX)).toBe(true);
  });

  it("should be idempotent", () => {
    const once = buildCancelledTitle("x".repeat(200));
    expect(buildCancelledTitle(once)).toBe(once);
  });

  it("should honour a custom max length", () => {
    const result = buildCancelledTitle("x".repeat(100), 50);
    expect(result).toHaveLength(50);
    expect(result.endsWith(CANCEL_TASK_SUFFIX)).toBe(true);
  });
});
