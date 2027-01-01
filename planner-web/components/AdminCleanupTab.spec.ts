// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, onMounted, ref } from "vue";
import api from "../utils/api";
import AdminCleanupTab from "./AdminCleanupTab.vue";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockGet = api.get as unknown as ReturnType<typeof vi.fn>;
const mockPost = api.post as unknown as ReturnType<typeof vi.fn>;
const mockPut = api.put as unknown as ReturnType<typeof vi.fn>;

function mountTab() {
  return mount(AdminCleanupTab, {
    global: {
      stubs: { Loading: true },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("onMounted", onMounted);
  vi.stubGlobal("useModalDialog", () => ref(null));
  mockGet.mockImplementation((url: string) => {
    if (url === "/cleanup/rules") {
      return Promise.resolve({
        data: {
          rules: [
            {
              projectId: "p1",
              enabled: true,
              deleteDoneTasksOlderThanDays: 30,
              deleteAttachmentsOlderThanDays: 90,
            },
          ],
        },
      });
    }
    if (url === "/projects") {
      return Promise.resolve({
        data: [
          { id: "p1", name: "Work", archived: false },
          { id: "p2", name: "Home", archived: true },
        ],
      });
    }
    return Promise.resolve({ data: {} });
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AdminCleanupTab", () => {
  it("loads rules, shows configured projects and adds/removes rules", async () => {
    const wrapper = mountTab();
    await flushPromises();

    const ruleProjects = wrapper
      .findAll(".rule-project")
      .map((el) => el.text().trim());
    expect(ruleProjects).toEqual(["Work"]);
    const numberInputs = wrapper.findAll(".rule-fields input");
    expect(((numberInputs[0]!.element) as HTMLInputElement).value).toBe("30");
    expect(((numberInputs[2]!.element) as HTMLInputElement).value).toBe("");

    const select = wrapper.get(".add-rule-row select");
    const options = select.findAll("option").map((o) => o.text());
    expect(options).toEqual(["Select a project…", "Home (archived)"]);
    await select.setValue("p2");
    await wrapper.get(".add-rule-row button").trigger("click");
    expect(wrapper.findAll(".rule-card")).toHaveLength(2);
    expect((wrapper.find(".add-rule-row select").element as HTMLInputElement).value).toBe("");

    await wrapper
      .findAll(".remove-rule-btn")[1]!
      .trigger("click");
    expect(wrapper.findAll(".rule-card")).toHaveLength(1);
  });

  it("shows an admin-only error when loading is forbidden", async () => {
    mockGet.mockRejectedValue({ response: { status: 403 } });
    const wrapper = mountTab();
    await flushPromises();
    expect(wrapper.get(".cleanup-error").text()).toContain(
      "Cleanup rules are restricted to admins.",
    );
  });

  it("runs a preview and renders counts, samples and empty state", async () => {
    mockPost.mockResolvedValueOnce({
      data: {
        projects: [
          {
            projectId: "p1",
            taskCount: 2,
            attachmentCount: 1,
            voiceMessageCount: 0,
            taskSamples: [{ id: "t1", title: "Old task", ageDays: 45 }],
            attachmentSamples: [
              {
                id: "a1",
                fileName: "voice.webm",
                isVoiceMessage: true,
                ageDays: 60,
              },
            ],
          },
        ],
      },
    });
    const wrapper = mountTab();
    await flushPromises();
    await wrapper
      .findAll(".cleanup-actions button")
      .find((b) => b.text().includes("Preview"))!
      .trigger("click");
    await flushPromises();

    expect(mockPost).toHaveBeenCalledWith("/cleanup/preview", {
      rules: [
        {
          projectId: "p1",
          deleteDoneTasksOlderThanDays: 30,
          deleteAttachmentsOlderThanDays: 90,
          deleteVoiceMessagesOlderThanDays: undefined,
          enabled: true,
        },
      ],
    });
    const preview = wrapper.get(".preview-panel");
    expect(preview.text()).toContain("Done tasks: 2");
    expect(preview.text()).toContain("Old task");
    expect(preview.text()).toContain("voice message");
    expect(wrapper.get(".preview-counts").text()).toContain(
      "attachments: 1",
    );

    mockPost.mockResolvedValueOnce({
      data: {
        projects: [
          {
            projectId: "p1",
            taskCount: 0,
            attachmentCount: 0,
            voiceMessageCount: 0,
            taskSamples: [],
            attachmentSamples: [],
          },
        ],
      },
    });
    await wrapper
      .findAll(".cleanup-actions button")
      .find((b) => b.text().includes("Preview"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".preview-empty").text()).toContain(
      "Nothing would be deleted right now.",
    );
  });

  it("shows preview errors", async () => {
    mockPost.mockRejectedValue({
      response: { data: { error: "Preview failed" } },
    });
    const wrapper = mountTab();
    await flushPromises();
    await wrapper
      .findAll(".cleanup-actions button")
      .find((b) => b.text().includes("Preview"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".cleanup-error").text()).toContain("Preview failed");
  });

  it("confirms and saves rules, handling success and failure", async () => {
    mockPut.mockResolvedValueOnce({
      data: {
        rules: [
          {
            projectId: "p1",
            enabled: true,
            deleteDoneTasksOlderThanDays: 30,
            deleteAttachmentsOlderThanDays: 90,
          },
        ],
      },
    });
    const wrapper = mountTab();
    await flushPromises();

    await wrapper
      .findAll(".cleanup-actions button")
      .find((b) => b.text().includes("Save rules"))!
      .trigger("click");
    const dialog = wrapper.find("dialog");
    expect(dialog.find(".confirm-lines").text()).toContain(
      "Work: every day, delete Done tasks older than 30 days, attachments older than 90 days.",
    );
    await dialog
      .findAll("button")
      .find((b) => b.text().includes("Save rules"))!
      .trigger("click");
    await flushPromises();
    expect(mockPut).toHaveBeenCalledWith("/cleanup/rules", {
      rules: [
        {
          projectId: "p1",
          deleteDoneTasksOlderThanDays: 30,
          deleteAttachmentsOlderThanDays: 90,
          deleteVoiceMessagesOlderThanDays: undefined,
          enabled: true,
        },
      ],
    });
    expect(wrapper.find(".cleanup-success").text()).toContain(
      "Cleanup rules saved",
    );

    mockPut.mockRejectedValueOnce({
      response: { data: { error: "Cannot save" } },
    });
    await wrapper
      .findAll(".cleanup-actions button")
      .find((b) => b.text().includes("Save rules"))!
      .trigger("click");
    await wrapper
      .find("dialog")
      .findAll("button")
      .find((b) => b.text().includes("Save rules"))!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".cleanup-error").text()).toContain("Cannot save");
  });
});
