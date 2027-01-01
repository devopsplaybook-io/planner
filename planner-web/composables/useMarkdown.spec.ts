// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown, renderMarkdownWithTaskLinks } from "./useMarkdown";

describe("renderMarkdown image origin policy", () => {
  it("keeps a site-relative image", () => {
    const html = renderMarkdown("![logo](/images/logo.svg)");
    expect(html).toContain("<img");
    expect(html).toContain('src="/images/logo.svg"');
  });

  it("keeps an absolute image on the app origin", () => {
    const html = renderMarkdown(
      `![logo](${window.location.origin}/images/logo.svg)`,
    );
    expect(html).toContain("<img");
    expect(html).toContain(`src="${window.location.origin}/images/logo.svg"`);
  });

  it("removes an external image", () => {
    const html = renderMarkdown("![pixel](https://tracker.example/pixel.png)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("tracker.example");
  });

  it("removes a protocol-relative image", () => {
    const html = renderMarkdown("![pixel](//tracker.example/pixel.png)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("tracker.example");
  });

  it("keeps an external link opening in a new tab", () => {
    const html = renderMarkdown("[site](https://example.com)");
    expect(html).toContain('<a href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("still strips script payloads", () => {
    const html = renderMarkdown("<script>alert(1)</script>");
    expect(html).not.toContain("<script");
  });
});

describe("renderMarkdownWithTaskLinks", () => {
  it("links task ids as internal badges without opening a new tab", () => {
    const html = renderMarkdownWithTaskLinks("See task-1 now.", [
      { id: "task-1", title: "Fix <bug> & $&" },
    ]);
    expect(html).toContain(
      '<a href="/tasks/task-1" class="task-badge">Fix &lt;bug&gt; &amp; $&amp;</a>',
    );
    expect(html).not.toContain('target="_blank"');
    expect(html).not.toContain('rel="noopener noreferrer"');
  });

  it("keeps external markdown links opening in a new tab", () => {
    const html = renderMarkdownWithTaskLinks("[site](https://example.com)", [
      { id: "task-1", title: "T" },
    ]);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("does not link task ids inside code blocks or existing links", () => {
    const html = renderMarkdownWithTaskLinks(
      "`task-1` and [see task-1](https://example.com)",
      [{ id: "task-1", title: "T" }],
    );
    expect(html).not.toContain("task-badge");
    expect(html).toContain("<code>task-1</code>");
    expect(html).toContain('href="https://example.com"');
  });

  it("strips scripts before injecting task links", () => {
    const html = renderMarkdownWithTaskLinks(
      '<script>alert("task-1")</script>',
      [{ id: "task-1", title: "T" }],
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("task-badge");
  });

  it("returns rendered markdown unchanged without tasks", () => {
    const html = renderMarkdownWithTaskLinks("See task-1.", []);
    expect(html).not.toContain("task-badge");
  });
});
