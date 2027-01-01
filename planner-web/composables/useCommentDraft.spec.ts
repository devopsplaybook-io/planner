import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearCommentDraft,
  loadCommentDraft,
  saveCommentDraft,
} from "./useCommentDraft";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("useCommentDraft", () => {
  it("returns an empty string for missing keys or keys that are not set", () => {
    expect(loadCommentDraft(null)).toBe("");
    expect(loadCommentDraft(undefined)).toBe("");
    expect(loadCommentDraft("planner.commentDraft.task.t1")).toBe("");
  });

  it("saves, loads and clears drafts", () => {
    saveCommentDraft("planner.commentDraft.task.t1", "draft text");
    expect(loadCommentDraft("planner.commentDraft.task.t1")).toBe("draft text");
    saveCommentDraft("planner.commentDraft.task.t1", "");
    expect(loadCommentDraft("planner.commentDraft.task.t1")).toBe("");
    expect(localStorage.getItem("planner.commentDraft.task.t1")).toBeNull();
  });

  it("removes the key when clearing and ignores null keys", () => {
    localStorage.setItem("planner.commentDraft.task.t1", "text");
    clearCommentDraft("planner.commentDraft.task.t1");
    expect(localStorage.getItem("planner.commentDraft.task.t1")).toBeNull();
    expect(() => saveCommentDraft(null, "ignored")).not.toThrow();
    expect(() => clearCommentDraft(null)).not.toThrow();
  });

  it("degrades gracefully when storage throws", () => {
    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("full");
      });
    const removeItem = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    expect(loadCommentDraft("planner.commentDraft.task.t1")).toBe("");
    expect(() => saveCommentDraft("planner.commentDraft.task.t1", "x")).not.toThrow();
    expect(() => clearCommentDraft("planner.commentDraft.task.t1")).not.toThrow();
    getItem.mockRestore();
    setItem.mockRestore();
    removeItem.mockRestore();
  });
});
