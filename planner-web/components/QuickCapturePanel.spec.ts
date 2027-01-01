// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, onUnmounted, ref } from "vue";
import QuickCapturePanel from "./QuickCapturePanel.vue";

const recording = { blob: new Blob(["audio"]), mimeType: "audio/webm" };

let supported = false;
let dictationStore: {
  language: string;
  uploadJob: ReturnType<typeof vi.fn>;
};
let offlineQueue: { enqueue: ReturnType<typeof vi.fn> };
let pushToast: ReturnType<typeof vi.fn>;
let recorder: {
  isRecording: ReturnType<typeof ref<boolean>>;
  elapsedSeconds: ReturnType<typeof ref<number>>;
  error: ReturnType<typeof ref<string>>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
};

function mountPanel() {
  return mount(QuickCapturePanel, {
    global: {
      stubs: {
        ProjectSelect: true,
      },
    },
  });
}

beforeEach(() => {
  supported = true;
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
  dictationStore = {
    language: "auto",
    uploadJob: vi.fn().mockResolvedValue({ jobId: "job-1" }),
  };
  offlineQueue = {
    enqueue: vi.fn().mockResolvedValue({ queued: true }),
  };
  pushToast = vi.fn();
  recorder = {
    isRecording: ref(false),
    elapsedSeconds: ref(0),
    error: ref(""),
    start: vi.fn(async () => {
      recorder.isRecording.value = true;
      recorder.elapsedSeconds.value = 65;
    }),
    stop: vi.fn(async () => {
      recorder.isRecording.value = false;
      return recording;
    }),
    cancel: vi.fn(async () => {
      recorder.isRecording.value = false;
    }),
  };

  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("onUnmounted", onUnmounted);
  vi.stubGlobal("isVoiceRecordingSupported", () => supported);
  vi.stubGlobal("useDictation", () => recorder);
  vi.stubGlobal("useOfflineDictationQueue", () => offlineQueue);
  vi.stubGlobal("useToasts", () => ({ pushToast }));
  vi.stubGlobal("useDictationStore", () => dictationStore);
  vi.stubGlobal("useRecommendationStore", () => ({
    dictationLanguages: ["auto", "en", "fr"],
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("QuickCapturePanel", () => {
  it("disables recording when unsupported and renders language choices", () => {
    supported = false;
    const wrapper = mountPanel();
    const button = wrapper.get(".record-button");
    expect(button.attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain(
      "Voice recording is not supported by this browser.",
    );
    const options = wrapper.findAll("select option").map((o) => o.text());
    expect(options).toHaveLength(3);
    expect(options[1]).toBe("English");
    expect(wrapper.text()).toContain("up to");
    expect(wrapper.text()).toContain("recordings");
  });

  it("records, shows the timer and uploads online with a success toast", async () => {
    const wrapper = mountPanel();
    expect(wrapper.find(".record-button").text()).toContain("Record");
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    expect(recorder.start).toHaveBeenCalled();
    expect(wrapper.find(".record-button.stop").text()).toContain("Save");
    expect(wrapper.get(".timer").text()).toContain("1:05");

    await wrapper.get("select").setValue("fr");
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();

    expect(recorder.stop).toHaveBeenCalled();
    expect(wrapper.emitted("close")).toHaveLength(1);
    expect(dictationStore.uploadJob).toHaveBeenCalledWith(
      recording.blob,
      "audio/webm",
      "fr",
      "quick_capture",
      null,
    );
    expect(pushToast).toHaveBeenCalledWith({
      kind: "success",
      title: "Saved to your inbox",
      url: "/inbox",
    });
  });

  it("queues offline recordings and reports failures", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    let wrapper = mountPanel();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    expect(dictationStore.uploadJob).not.toHaveBeenCalled();
    expect(offlineQueue.enqueue).toHaveBeenCalledWith({
      blob: recording.blob,
      mimeType: "audio/webm",
      language: "auto",
      projectId: null,
    });
    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "info", title: "Queued offline" }),
    );

    offlineQueue.enqueue.mockResolvedValueOnce({
      queued: false,
      error: "Queue full",
    });
    wrapper.unmount();
    wrapper = mountPanel();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    expect(pushToast).toHaveBeenLastCalledWith({
      kind: "error",
      title: "Capture not saved",
      message: "Queue full",
    });

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    dictationStore.uploadJob.mockRejectedValueOnce(new Error("Network down"));
    wrapper.unmount();
    wrapper = mountPanel();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    expect(pushToast).toHaveBeenLastCalledWith({
      kind: "error",
      title: "Capture failed",
      message: "Network down",
    });
  });

  it("cancels an active recording on unmount", async () => {
    const wrapper = mountPanel();
    await wrapper.get(".record-button").trigger("click");
    await flushPromises();
    expect(recorder.isRecording.value).toBe(true);
    wrapper.unmount();
    expect(recorder.cancel).toHaveBeenCalled();
  });
});
