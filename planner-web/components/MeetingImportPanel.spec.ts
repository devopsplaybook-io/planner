// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, onUnmounted, ref } from "vue";
import api from "../utils/api";
import MeetingImportPanel from "./MeetingImportPanel.vue";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockGet = api.get as unknown as ReturnType<typeof vi.fn>;

let inboxStore: {
  importMeeting: ReturnType<typeof vi.fn>;
  fetchBadge: ReturnType<typeof vi.fn>;
};
let pushToast: ReturnType<typeof vi.fn>;

function mountPanel() {
  return mount(MeetingImportPanel, {
    global: {
      stubs: {
        ProjectSelect: true,
      },
    },
  });
}

function chooseFile(wrapper: ReturnType<typeof mount>, file: File) {
  const input = wrapper.get('input[type="file"]');
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [file],
  });
  return input.trigger("change");
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("onUnmounted", onUnmounted);
  inboxStore = {
    importMeeting: vi.fn(),
    fetchBadge: vi.fn().mockResolvedValue(undefined),
  };
  pushToast = vi.fn();
  vi.stubGlobal("useInboxStore", () => inboxStore);
  vi.stubGlobal("useToasts", () => ({ pushToast }));
  vi.stubGlobal("useDictationStore", () => ({ language: "en", keepAudio: true }));
  vi.stubGlobal("useRecommendationStore", () => ({
    dictationLanguages: ["auto", "en", "fr"],
    dictationImportMaxMb: 500,
    dictationImportMaxDurationSeconds: 3600,
    dictationAudioRetentionDays: 30,
    dictationAudioKeepMaxMb: 2000,
  }));
  mockGet.mockResolvedValue({
    data: { status: "done", stage: "done", segmentsTotal: 2, segmentsDone: 2 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("MeetingImportPanel", () => {
  it("shows limits, validates file size and enables import", async () => {
    const wrapper = mountPanel();
    expect(wrapper.text()).toContain("up to 60 minutes, 500 MB");
    expect(wrapper.text()).toContain("Keep the audio for 30 days");
    expect(wrapper.findAll("select option").map((o) => o.text())).toHaveLength(3);
    expect(
      (wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked,
    ).toBe(true);

    const importButton = () =>
      wrapper.findAll(".actions button").find((b) => b.text().includes("Import"))!;
    expect(importButton().attributes("disabled")).toBeDefined();

    const big = new File(["x"], "big.mp3", { type: "audio/mpeg" });
    Object.defineProperty(big, "size", { value: 501 * 1024 * 1024 });
    await chooseFile(wrapper, big);
    expect(wrapper.get(".error").text()).toBe("The file is larger than 500 MB.");
    expect(importButton().attributes("disabled")).toBeDefined();

    const small = new File(["audio"], "meeting.mp3", { type: "audio/mpeg" });
    Object.defineProperty(small, "size", { value: 2 * 1024 * 1024 });
    await chooseFile(wrapper, small);
    expect(wrapper.find(".error").exists()).toBe(false);
    expect(wrapper.get(".file-label").text()).toContain("meeting.mp3 (2 MB)");
    expect(importButton().attributes("disabled")).toBeUndefined();
  });

  it("uploads with progress, polls to completion and opens the inbox", async () => {
    let progress: ((value: number) => void) | undefined;
    let resolveImport: (value: unknown) => void = () => {};
    inboxStore.importMeeting.mockImplementation(
      (form: FormData, onProgress: (value: number) => void) => {
        expect(form.get("language")).toBe("en");
        expect(form.get("keepAudio")).toBe("true");
        expect(form.get("file")).toBeInstanceOf(File);
        progress = onProgress;
        return new Promise((resolve) => {
          resolveImport = resolve;
        });
      },
    );

    const wrapper = mountPanel();
    const file = new File(["audio"], "meeting.mp3", { type: "audio/mpeg" });
    Object.defineProperty(file, "size", { value: 1024 });
    await chooseFile(wrapper, file);
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Import"))!
      .trigger("click");
    await flushPromises();

    progress?.(40);
    await flushPromises();
    expect(wrapper.text()).toContain("Uploading 40%");
    expect(wrapper.get(".progress-bar").attributes("style")).toContain(
      "width: 40%",
    );

    resolveImport({ jobId: "job-1" });
    await flushPromises();
    expect(mockGet).toHaveBeenCalledWith("/dictation/job-1");
    expect(pushToast).toHaveBeenCalledWith({
      kind: "success",
      title: "Meeting ready",
      message: "The transcript, summary and action items are in your inbox.",
      url: "/inbox",
    });
    expect(inboxStore.fetchBadge).toHaveBeenCalled();
    expect(wrapper.emitted("open-inbox")).toHaveLength(1);
  });

  it("handles conflict jobs, errors and failed polling", async () => {
    inboxStore.importMeeting.mockResolvedValueOnce({
      conflictJobId: "job-existing",
    });
    mockGet.mockResolvedValueOnce({
      data: { status: "processing", stage: "transcribing", segmentsTotal: 4, segmentsDone: 2 },
    });
    let wrapper = mountPanel();
    const file = new File(["audio"], "meeting.mp3", { type: "audio/mpeg" });
    Object.defineProperty(file, "size", { value: 1024 });
    await chooseFile(wrapper, file);
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Import"))!
      .trigger("click");
    await flushPromises();

    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "info", title: "An import is already running" }),
    );
    expect(wrapper.get(".stage").text()).toContain(
      "Transcribing segment 3 of 4",
    );
    expect(wrapper.get(".progress-bar").attributes("style")).toContain(
      "width: 50%",
    );

    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Open inbox"))!
      .trigger("click");
    expect(wrapper.emitted("open-inbox")).toHaveLength(1);
    wrapper.unmount();

    inboxStore.importMeeting.mockResolvedValueOnce({ error: "Upload rejected" });
    wrapper = mountPanel();
    await chooseFile(
      wrapper,
      Object.assign(new File(["x"], "a.mp3"), {}),
    );
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Import"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".error").text()).toBe("Upload rejected");

    inboxStore.importMeeting.mockResolvedValueOnce({ jobId: "job-err" });
    mockGet.mockResolvedValueOnce({
      data: { status: "error", stage: "error", error: "Bad audio" },
    });
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Import"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.find(".error").text()).toContain("Bad audio");
    expect(pushToast).toHaveBeenLastCalledWith({
      kind: "error",
      title: "Meeting import failed",
      message: "Bad audio",
    });
  });

  it("closes and resets the panel", async () => {
    const wrapper = mountPanel();
    await wrapper
      .findAll(".actions button")
      .find((b) => b.text().includes("Cancel"))!
      .trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});
