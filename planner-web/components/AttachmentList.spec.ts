// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import AttachmentList from "./AttachmentList.vue";

const attachments = [
  { id: "img", fileName: "photo.png" },
  { id: "aud", fileName: "voice.webm" },
  { id: "pdf", fileName: "doc.pdf" },
  { id: "txt", fileName: "notes.txt" },
];

function mountList(props = {}) {
  return mount(AttachmentList, {
    props: {
      attachments,
      previewUrls: {
        img: "blob:img",
        aud: "blob:aud",
        pdf: "blob:pdf",
      },
      ...props,
    },
  });
}

describe("AttachmentList", () => {
  it("renders attachments with count and preview hint", () => {
    const wrapper = mountList({ showPreviewHint: true });
    expect(wrapper.get("summary").text()).toContain("Attachments");
    expect(wrapper.get(".count-badge").text()).toBe("4");
    expect(wrapper.get(".attachment-preview-hint").text()).toContain(
      "up to 5 MB per file",
    );
    expect(wrapper.findAll(".attachment-item")).toHaveLength(4);
    expect(wrapper.find("img.attachment-preview").attributes("src")).toBe(
      "blob:img",
    );
    expect(wrapper.find("audio.attachment-audio").attributes("src")).toBe(
      "blob:aud",
    );
    const linkTexts = wrapper
      .findAll("a.attachment-link")
      .map((link) => link.text());
    expect(linkTexts.some((text) => text.includes("doc.pdf"))).toBe(true);
    expect(linkTexts.some((text) => text.includes("notes.txt"))).toBe(true);
  });

  it("hides audio and preview states/statuses when disabled", () => {
    const wrapper = mountList({
      showAudio: false,
      showPreviewStatus: false,
      previewStates: { img: "loading", pdf: "too-large" },
    });
    expect(wrapper.find("audio").exists()).toBe(false);
    expect(wrapper.find(".attachment-preview-status").exists()).toBe(false);
    expect(wrapper.find(".attachment-preview-hint").exists()).toBe(false);
  });

  it("renders preview states and the default empty text", () => {
    const states = mountList({
      previewStates: { img: "loading", pdf: "too-large", aud: "error" },
    });
    const statuses = states.findAll(".attachment-preview-status");
    expect(statuses).toHaveLength(3);
    expect(statuses.map((s) => s.text()).join("|")).toContain(
      "Loading preview",
    );
    expect(states.text()).toContain("Preview unavailable (over 5 MB)");
    expect(states.text()).toContain("Preview unavailable — download to open");

    const empty = mount(AttachmentList, {
      props: { attachments: [], emptyText: "No attachments yet." },
    });
    expect(empty.text()).toContain("No attachments yet.");
    expect(empty.find(".count-badge").exists()).toBe(false);
  });

  it("emits preview, download, delete, and toggle events", async () => {
    const wrapper = mountList();
    await wrapper.get("img.attachment-preview").trigger("click");
    expect(wrapper.emitted("preview")?.[0]).toEqual([
      { fileName: "photo.png", url: "blob:img" },
    ]);

    const pdfLink = wrapper
      .findAll("a.attachment-link")
      .find((link) => link.text().includes("doc.pdf"));
    await pdfLink!.trigger("click");
    expect(wrapper.emitted("preview")?.[1]).toEqual([
      { fileName: "doc.pdf", url: "blob:pdf" },
    ]);
    expect(wrapper.emitted("download")).toBeUndefined();

    await wrapper.findAll(".attachment-item")[3]!.get("button").trigger("click");
    expect(wrapper.emitted("delete")?.[0]).toEqual(["txt"]);

    await wrapper.get("details").trigger("toggle");
    expect(wrapper.emitted("toggle")).toHaveLength(1);
  });

  it("emits downloads for non-previewable items and calls row refs", async () => {
    const setRowRef = vi.fn();
    const wrapper = mountList({ setRowRef });
    expect(wrapper.findAll(".attachment-item")).toHaveLength(
      attachments.length,
    );
    expect(setRowRef).toHaveBeenCalledWith("img", expect.any(HTMLElement));
    expect(setRowRef).toHaveBeenCalledWith("txt", expect.any(HTMLElement));

    const downloadLink = wrapper
      .findAll("a.attachment-link")
      .find((link) => link.text().includes("notes.txt"));
    await downloadLink!.trigger("click");
    expect(wrapper.emitted("download")?.[0]).toEqual([attachments[3]]);
  });

  it("uploads the chosen file and resets the input", async () => {
    const wrapper = mountList();
    const input = wrapper.get("input[type=file]");
    const file = new File(["hello"], "hello.txt", { type: "text/plain" });
    Object.defineProperty(input.element, "files", {
      value: [file],
      configurable: true,
    });
    await wrapper.get("form.add-attachment").trigger("submit");
    expect(wrapper.emitted("upload")?.[0]).toEqual([file]);

    wrapper.vm.resetUploadInput();
    expect((input.element as HTMLInputElement).value).toBe("");
  });
});
