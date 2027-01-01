import { describe, expect, it } from "vitest";
import {
  groupTasksByDate,
  groupTasksByStatus,
  type TaskLike,
} from "./taskGrouping";

describe("groupTasksByStatus", () => {
  it("groups tasks by status in one pass", () => {
    const tasks: TaskLike[] = [
      { id: "1", status: "Todo", dateCreated: "2026-01-01T10:00:00Z" },
      { id: "2", status: "Done", dateCreated: "2026-01-01T09:00:00Z" },
      { id: "3", status: "Todo", dateCreated: "2026-01-01T11:00:00Z" },
    ];
    const grouped = groupTasksByStatus(tasks);
    expect(grouped.get("Todo")?.map((t) => t.id)).toEqual(["3", "1"]);
    expect(grouped.get("Done")?.map((t) => t.id)).toEqual(["2"]);
    expect(grouped.has("Missing")).toBe(false);
  });

  it("sorts each bucket by dateUpdated, falling back to dateCreated", () => {
    const tasks: TaskLike[] = [
      {
        id: "old",
        status: "Todo",
        dateCreated: "2025-01-01T00:00:00Z",
        dateUpdated: "2026-02-01T00:00:00Z",
      },
      {
        id: "middle",
        status: "Todo",
        dateCreated: "2026-01-15T00:00:00Z",
      },
      {
        id: "newest",
        status: "Todo",
        dateCreated: "2024-01-01T00:00:00Z",
        dateUpdated: "2026-03-01T00:00:00Z",
      },
    ];
    expect(groupTasksByStatus(tasks).get("Todo")?.map((t) => t.id)).toEqual([
      "newest",
      "old",
      "middle",
    ]);
  });

  it("keeps dangling statuses as their own buckets", () => {
    const tasks: TaskLike[] = [{ id: "x", status: "Custom Dangling" }];
    expect(groupTasksByStatus(tasks).get("Custom Dangling")?.map((t) => t.id)).toEqual([
      "x",
    ]);
  });
});

describe("groupTasksByDate", () => {
  it("groups tasks by the YYYY-MM-DD prefix of dueDate, preserving order", () => {
    const tasks: TaskLike[] = [
      { id: "1", status: "Todo", dueDate: "2026-12-10T08:00:00.000Z" },
      { id: "2", status: "Todo", dueDate: "2026-12-11" },
      { id: "3", status: "Todo", dueDate: "2026-12-10" },
    ];
    const grouped = groupTasksByDate(tasks);
    expect(grouped.get("2026-12-10")?.map((t) => t.id)).toEqual(["1", "3"]);
    expect(grouped.get("2026-12-11")?.map((t) => t.id)).toEqual(["2"]);
  });

  it("omits tasks without a due date", () => {
    const grouped = groupTasksByDate([
      { id: "1", status: "Todo", dueDate: null },
      { id: "2", status: "Todo" },
    ]);
    expect(grouped.size).toBe(0);
  });
});
