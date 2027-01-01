// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref } from "vue";

import NotesPage from "./index.vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useDialogCloseRefresh", () => {});
vi.stubGlobal("useRegularRefresh", () => {});

const notesStore = {
  notes: [] as Record<string, unknown>[],
  fetchAll: vi.fn(async () => undefined),
  searchNotes: vi.fn(),
};
const projectsStore = {
  selectedProjectFilter: "",
  fetchAll: vi.fn(async () => undefined),
  setProjectFilter: vi.fn(),
  subtreeProjectIds: vi.fn(() => []),
};
const router = { replace: vi.fn() };
const route = { path: "/notes", query: {} };

vi.stubGlobal("useNotesStore", () => notesStore);
vi.stubGlobal("useProjectsStore", () => projectsStore);
vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useRoute", () => route);

const NullStub = defineComponent({ render: () => null });
const NoteCardStub = defineComponent({
  name: "NoteCard",
  props: { note: { type: Object, required: true } },
  setup(props) {
    return () =>
      h(
        "div",
        { class: "note-card-stub" },
        (props.note as { title: string }).title,
      );
  },
});
const stubs = {
  NoteCard: NoteCardStub,
  NoteCreateDialog: NullStub,
  ProjectSelect: NullStub,
  LabelMultiSelect: NullStub,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  notesStore.notes = [];
  notesStore.fetchAll.mockClear();
  notesStore.searchNotes.mockReset();
  projectsStore.fetchAll.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("notes search races", () => {
  it("ignores an older search response that resolves after a newer query", async () => {
    const first = deferred<Record<string, unknown>[]>();
    const second = deferred<Record<string, unknown>[]>();
    notesStore.searchNotes
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const wrapper = mount(NotesPage, { global: { components: stubs } });
    await flushPromises();

    const input = wrapper.find(".search-input");
    await input.setValue("a");
    await vi.advanceTimersByTimeAsync(300);
    expect(notesStore.searchNotes).toHaveBeenCalledWith({ q: "a" });
    expect(wrapper.find(".loading-indicator").exists()).toBe(true);

    await input.setValue("ab");
    await vi.advanceTimersByTimeAsync(300);
    expect(notesStore.searchNotes).toHaveBeenCalledWith({ q: "ab" });

    // The stale first request resolves while the newer one is still pending:
    // its results are dropped and the loading state stays on.
    first.resolve([
      { id: "n-old", projectId: "p1", title: "Old note", labels: [] },
    ]);
    await flushPromises();
    expect(wrapper.text()).not.toContain("Old note");
    expect(wrapper.find(".loading-indicator").exists()).toBe(true);

    second.resolve([
      { id: "n-new", projectId: "p1", title: "New note", labels: [] },
    ]);
    await flushPromises();
    expect(wrapper.text()).toContain("New note");
    expect(wrapper.text()).not.toContain("Old note");
    expect(wrapper.find(".loading-indicator").exists()).toBe(false);
    expect(wrapper.findAll(".note-card-stub")).toHaveLength(1);
  });

  it("clears results and invalidates a pending search when the query is emptied", async () => {
    const pending = deferred<Record<string, unknown>[]>();
    notesStore.searchNotes.mockReturnValueOnce(pending.promise);
    const wrapper = mount(NotesPage, { global: { components: stubs } });
    await flushPromises();

    const input = wrapper.find(".search-input");
    await input.setValue("a");
    await vi.advanceTimersByTimeAsync(300);
    expect(notesStore.searchNotes).toHaveBeenCalledTimes(1);

    await input.setValue("");
    await vi.advanceTimersByTimeAsync(300);

    pending.resolve([
      { id: "n-late", projectId: "p1", title: "Late note", labels: [] },
    ]);
    await flushPromises();
    expect(wrapper.text()).not.toContain("Late note");
    expect(wrapper.find(".loading-indicator").exists()).toBe(false);
  });
});
