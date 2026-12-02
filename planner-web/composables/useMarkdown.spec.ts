// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./useMarkdown";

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
