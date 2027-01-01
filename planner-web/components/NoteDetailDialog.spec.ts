// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
} from "vue";
import api from "../utils/api";
import AttachmentList from "./AttachmentList.vue";
import NoteDetailDialog from "./NoteDetailDialog.vue";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockGet = api.get as unknown as ReturnType<typeof vi.fn>;

const InlineDictationButtonStub = defineComponent({
  name: "InlineDictationButton",
  props: {
    target: { type: [Object, Function], default: null },
    ariaLabel: { type: String, default: "" },
    disabled: { type: Boolean, default: false },
    showButton: { type: Boolean, default: true },
    projectId: { type: String, default: null },
  },
  render: () => null,
});

const LabelMultiSelectStub = defineComponent({
  name: "LabelMultiSelect",
  props: {
    modelValue: { type: Array, default: () => [] },
    suggestions: { type: Array, default: () => [] },
    excludePrefixes: { type: Array, default: () => [] },
  },
  emits: ["update:modelValue"],
  setup(_props, { emit }) {
    return () =>
      h(
        "button",
        {
          class: "labels-stub",
          type: "button",
          onClick: () => emit("update:modelValue", ["label-b"]),
        },
        "pick label",
      );
  },
});

const CommentComposerStub = defineComponent({
  name: "CommentComposer",
  props: {
    modelValue: { type: String, default: "" },
    draftKey: { type: String, default: null },
    placeholder: { type: String, default: "" },
    busy: { type: Boolean, default: false },
    allowVoice: { type: Boolean, default: false },
    taskId: { type: String, default: null },
  },
  emits: ["update:modelValue", "submit"],
  setup(props, { emit }) {
    return () =>
      h("div", { class: "composer-stub" }, [
        h("textarea", {
          class: "composer-input",
          value: props.modelValue,
          onInput: (event) => emit("update:modelValue", (event.target as HTMLTextAreaElement).value),
        }),
      ]);
  },
});

const note = {
  id: "note-1",
  projectId: "p1",
  title: "My note",
  description: "Body **text**",
  labels: ["label-a"],
  comments: [
    {
      id: "c1",
      userId: "u1",
      userName: "Alice",
      text: "First",
      dateCreated: "2027-01-01T09:00:00.000Z",
    },
  ],
  attachments: [
    { id: "att-1", fileName: "report.txt", dateCreated: "2027-01-01T09:00:00.000Z" },
  ],
};

let notesStore: ReturnType<typeof makeNotesStore>;
let authStore: Record<string, unknown>;

function makeNotesStore() {
  const store = {
    currentNote: null as typeof note | null,
    fetchById: vi.fn(async (_id: string) => {
      store.currentNote = structuredClone(note);
    }),
    update: vi.fn().mockResolvedValue(undefined),
    setLabels: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    addComment: vi.fn().mockResolvedValue(undefined),
    updateComment: vi.fn().mockResolvedValue(undefined),
    deleteComment: vi.fn().mockResolvedValue(undefined),
    uploadAttachment: vi.fn().mockResolvedValue(undefined),
    deleteAttachment: vi.fn().mockResolvedValue(undefined),
  };
  return store;
}

function installAutoImportStubs() {
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("nextTick", nextTick);
  vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
  vi.stubGlobal("useModalDialog", () => ref(null));
  vi.stubGlobal("useOverflowCollapse", () => ({
    expanded: ref(false),
    overflowing: ref(false),
    setContentEl: () => {},
    toggle: () => {},
    reset: () => {},
  }));
  vi.stubGlobal("useSectionState", () => ({
    isSectionOpen: () => false,
    onSectionToggle: () => {},
    forceSectionOpen: () => {},
    reset: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("useNotesStore", () => notesStore);
  vi.stubGlobal("useProjectsStore", () => ({
    projects: [{ id: "p1", name: "Work" }],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  }));
  vi.stubGlobal("useLabelsStore", () => ({
    labels: [],
    fetchAll: vi.fn().mockResolvedValue(undefined),
  }));
  vi.stubGlobal("useAuthStore", () => authStore);
}

function mountDialog(noteId = "note-1") {
  return mount(NoteDetailDialog, {
    props: { noteId },
    global: {
      stubs: {
        ProjectSelect: true,
        LabelMultiSelect: LabelMultiSelectStub,
        AttachmentFullscreenViewer: true,
        InlineDictationButton: InlineDictationButtonStub,
        CommentComposer: CommentComposerStub,
      },
    },
  });
}

beforeEach(() => {
  localStorage.clear();
  notesStore = makeNotesStore();
  authStore = {
    isAdmin: false,
    currentUser: { id: "u1", name: "Alice" },
  };
  installAutoImportStubs();
  mockGet.mockImplementation((url: string) => {
    if (url.includes("attachments")) {
      return Promise.resolve({ data: new Blob(["x"]) });
    }
    return Promise.resolve({ data: {} });
  });
  Object.assign(URL, {
    createObjectURL: vi.fn(() => "blob:preview"),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("NoteDetailDialog", () => {
  it("renders note details, project display name, labels and comments", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    expect(notesStore.fetchById).toHaveBeenCalledWith("note-1");
    expect(wrapper.find("h2").text()).toBe("My note");
    expect(wrapper.text()).toContain("Work");
    expect(wrapper.find(".tag-list").text()).toContain("label-a");
    expect(wrapper.find("#comments-list").text()).toContain("First");
    expect(wrapper.find("details.compact-section summary").text()).toContain(
      "1",
    );

    await wrapper.find('button[aria-label="Close"]').trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("edits title/description, saves and replaces changed labels", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();

    await wrapper.find(".edit-section input[type=text]").setValue("Renamed");
    const description = wrapper.find(".edit-section textarea");
    await description.setValue("Updated body");
    await wrapper.find(".labels-stub").trigger("click");
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();

    expect(notesStore.update).toHaveBeenCalledWith("note-1", {
      title: "Renamed",
      description: "Updated body",
      projectId: "p1",
    });
    expect(notesStore.setLabels).toHaveBeenCalledWith("note-1", ["label-b"]);
    expect(notesStore.fetchById).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted("updated")).toHaveLength(1);
    expect(wrapper.find('button[aria-label="Edit"]').exists()).toBe(true);
  });

  it("cancels editing without saving", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();
    await wrapper.find(".edit-section input[type=text]").setValue("Discarded");
    await wrapper.find('button[aria-label="Cancel"]').trigger("click");
    await flushPromises();

    expect(notesStore.update).not.toHaveBeenCalled();
    expect(wrapper.find("h2").text()).toBe("My note");
  });

  it("shows an inline dismissible error banner when saving fails", async () => {
    notesStore.update.mockRejectedValue({
      response: { data: { error: "Save failed" } },
    });
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();

    expect(wrapper.find(".dialog-error").text()).toContain("Save failed");
    expect(alertSpy).not.toHaveBeenCalled();
    await wrapper.find(".dialog-error-dismiss").trigger("click");
    expect(wrapper.find(".dialog-error").exists()).toBe(false);
  });

  it("adds and edits comments through CommentThread", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    const addForm = wrapper.find("form.add-comment");
    await addForm.find(".composer-input").setValue("New comment");
    await addForm.trigger("submit");
    await flushPromises();
    expect(notesStore.addComment).toHaveBeenCalledWith("note-1", "New comment");

    await wrapper.get('[aria-label="Edit comment"]').trigger("click");
    await flushPromises();
    const editForm = wrapper.find(".comment-edit-form");
    await editForm.find(".composer-input").setValue("Edited comment");
    await editForm.findAll(".comment-edit-actions button").at(-1)!.trigger("click");
    await flushPromises();
    expect(notesStore.updateComment).toHaveBeenCalledWith(
      "note-1",
      "c1",
      "Edited comment",
    );
  });

  it("confirms and deletes a comment", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper.get('[aria-label="Delete comment"]').trigger("click");
    await flushPromises();
    const commentDialog = wrapper
      .findAll("dialog.inner-dialog")
      .at(-1)!;
    await commentDialog.find("button.contrast").trigger("click");
    await flushPromises();

    expect(notesStore.deleteComment).toHaveBeenCalledWith("note-1", "c1");
  });

  it("uploads and deletes attachments", async () => {
    const wrapper = mountDialog();
    await flushPromises();
    const attachmentList = wrapper.findComponent(AttachmentList);
    const file = new File(["x"], "doc.txt", { type: "text/plain" });

    attachmentList.vm.$emit("upload", file);
    await flushPromises();
    expect(notesStore.uploadAttachment).toHaveBeenCalledWith("note-1", file);

    attachmentList.vm.$emit("delete", "att-1");
    await flushPromises();
    expect(notesStore.deleteAttachment).toHaveBeenCalledWith("note-1", "att-1");
  });

  it("confirms deletion of the note and emits close", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    await wrapper.find(".advanced-menu a.danger-item").trigger("click");
    await flushPromises();
    const deleteDialog = wrapper.find("dialog.inner-dialog");
    await deleteDialog.find("button.contrast").trigger("click");
    await flushPromises();

    expect(notesStore.remove).toHaveBeenCalledWith("note-1");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("resets dialog error and viewer state when switching notes", async () => {
    notesStore.update.mockRejectedValue(new Error("offline"));
    const wrapper = mountDialog();
    await flushPromises();
    await wrapper.find('button[aria-label="Edit"]').trigger("click");
    await flushPromises();
    await wrapper.find('button[aria-label="Save"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".dialog-error").text()).toContain(
      "Failed to update note",
    );

    await wrapper.setProps({ noteId: "note-2" });
    await flushPromises();
    expect(wrapper.find(".dialog-error").exists()).toBe(false);
    expect(notesStore.fetchById).toHaveBeenLastCalledWith("note-2");
  });
});
