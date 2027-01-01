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
      "<p>See <a href=\"/tasks/task-1\" class=\"task-badge\">Fix $&amp; $' $` $$</a> now.</p>",
    );
  });

  it("replaces every occurrence of the task id", () => {
    const out = injectTaskLinks("task-1 and task-1", [
      { id: "task-1", title: "T" },
    ]);
    expect(out.match(/class="task-badge"/g)).toHaveLength(2);
  });
});

describe("injectTaskLinks DOM-safe replacement", () => {
  it("escapes the task title exactly once", () => {
    const out = injectTaskLinks("<p>See task-1.</p>", [
      { id: "task-1", title: '<b>"A" & B</b>' },
    ]);
    expect(out).toBe(
      '<p>See <a href="/tasks/task-1" class="task-badge">&lt;b&gt;"A" &amp; B&lt;/b&gt;</a>.</p>',
    );
    expect(out).not.toContain("<b>");
  });

  it("never rewrites attributes containing the task id", () => {
    const html = '<p><img alt="task-1" src="/images/logo.svg"></p>';
    const out = injectTaskLinks(html, [{ id: "task-1", title: "Title" }]);
    expect(out).not.toContain("task-badge");
    expect(out).toContain('alt="task-1"');
    expect(out).toContain('src="/images/logo.svg"');
  });

  it("leaves links, code and pre blocks untouched", () => {
    const html =
      '<p><a href="/tasks/task-1">task-1</a> <code>task-1</code></p><pre>task-1</pre>';
    const out = injectTaskLinks(html, [{ id: "task-1", title: "Title" }]);
    expect(out).not.toContain("task-badge");
    expect(out).toBe(html);
  });

  it("prefers the longest matching task id", () => {
    const out = injectTaskLinks("<p>task-10 and task-1</p>", [
      { id: "task-1", title: "One" },
      { id: "task-10", title: "Ten" },
    ]);
    expect(out).toContain('href="/tasks/task-10" class="task-badge">Ten</a>');
    expect(out).toContain('href="/tasks/task-1" class="task-badge">One</a>');
  });

  it("returns the input when no tasks or markup exist", () => {
    expect(injectTaskLinks("", [{ id: "task-1", title: "T" }])).toBe("");
    expect(injectTaskLinks("<p>task-1</p>", [{ id: "task-1", title: "T" }]))
      .toContain("task-badge");
  });
});
