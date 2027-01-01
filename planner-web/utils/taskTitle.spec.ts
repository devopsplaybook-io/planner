import { describe, expect, it } from "vitest";
import {
  MAX_TASK_TITLE_LENGTH,
  TASK_TITLE_REQUIRED_ERROR,
  TASK_TITLE_TOO_LONG_ERROR,
  validateTaskTitle,
} from "./taskTitle";

describe("validateTaskTitle", () => {
  it("trims and accepts a normal title", () => {
    expect(validateTaskTitle("  Write report  ")).toEqual({
      value: "Write report",
      error: null,
    });
  });

  it.each([
    ["", TASK_TITLE_REQUIRED_ERROR],
    ["   ", TASK_TITLE_REQUIRED_ERROR],
  ])("rejects blank title %j", (input, error) => {
    expect(validateTaskTitle(input)).toEqual({ value: "", error });
  });

  it("accepts a title of exactly the maximum length", () => {
    const value = "x".repeat(MAX_TASK_TITLE_LENGTH);
    expect(validateTaskTitle(` ${value} `)).toEqual({ value, error: null });
  });

  it("rejects a title longer than the maximum", () => {
    const value = "x".repeat(MAX_TASK_TITLE_LENGTH + 1);
    expect(validateTaskTitle(value)).toEqual({
      value,
      error: TASK_TITLE_TOO_LONG_ERROR,
    });
  });

  it("rejects non-string values as missing", () => {
    expect(validateTaskTitle(null).error).toBe(TASK_TITLE_REQUIRED_ERROR);
    expect(validateTaskTitle(undefined).error).toBe(TASK_TITLE_REQUIRED_ERROR);
  });
});
