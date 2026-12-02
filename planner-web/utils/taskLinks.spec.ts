import { describe, expect, it } from "vitest";
import { injectTaskLinks } from "./taskLinks";

describe("injectTaskLinks", () => {
  it("returns the input when there is no task list", () => {
    expect(injectTaskLinks("<p>hello</p>", undefined)).toBe("<p>hello</p>");
    expect(injectTaskLinks("<p>hello</p>", [])).toBe("<p>hello</p>");
  });

  it("keeps $ patterns in a task title literal instead of expanding them", () => {
    const html = "<p>See task-1 now.</p>";
    const out = injectTaskLinks(html, [
      { id: "task-1", title: "Fix $& $' $` $$" },
    ]);
    expect(out).toBe(
      '<p>See <a href="/tasks/task-1" class="task-badge">Fix $&amp; $&#39; $` $$</a> now.</p>',
    );
  });

  it("replaces every occurrence of the task id", () => {
    const out = injectTaskLinks("task-1 and task-1", [
      { id: "task-1", title: "T" },
    ]);
    expect(out.match(/class="task-badge"/g)).toHaveLength(2);
  });
});
