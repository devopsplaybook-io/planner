// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import CommentThread from "./CommentThread.vue";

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
        h(
          "button",
          {
            class: "composer-submit",
            type: "button",
            onClick: () => emit("submit"),
          },
          "compose",
        ),
      ]);
  },
});

let observerInstances: FakeResizeObserver[] = [];

class FakeResizeObserver {
  callback: ResizeObserverCallback;
  observed: Element[] = [];
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observerInstances.push(this);
  }
  observe(target: Element) {
    this.observed.push(target);
    // Real ResizeObserver notifications are asynchronous; firing synchronously
    // from a template ref callback would re-enter rendering.
    Promise.resolve().then(() => {
      if (this.observed.includes(target)) {
        this.callback([], this as unknown as ResizeObserver);
      }
    });
  }
  unobserve(target: Element) {
    this.observed = this.observed.filter((el) => el !== target);
  }
  disconnect() {
    this.observed = [];
  }
}

const comments = [
  {
    id: "c1",
    userId: "u1",
    userName: "Alice",
    text: "First **comment**",
    dateCreated: "2027-01-01T09:00:00.000Z",
    dateUpdated: "2027-01-01T09:05:00.000Z",
  },
  {
    id: "c2",
    userId: "u2",
    text: "Second",
    dateCreated: "2027-01-01T10:00:00.000Z",
  },
  {
    id: "c3",
    userId: "u1",
    userName: "Alice",
    text: "Third",
    dateCreated: "2027-01-01T11:00:00.000Z",
  },
];

function mountThread(props = {}) {
  return mount(CommentThread, {
    props: {
      comments,
      draftScope: "task.t1",
      canManageComment: () => true,
      ...props,
    },
    global: {
      components: { CommentComposer: CommentComposerStub },
    },
  });
}

beforeEach(() => {
  localStorage.clear();
  observerInstances = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("CommentThread", () => {
  it("renders the empty state", () => {
    const wrapper = mountThread({ comments: [] });
    expect(wrapper.text()).toContain("No comments yet.");
    expect(wrapper.find("#comments-list").exists()).toBe(true);
  });

  it("renders comment metadata and sanitized markdown", () => {
    const wrapper = mountThread();
    const first = wrapper.get("#comment-c1");
    expect(first.text()).toContain("Alice");
    expect(first.text()).toContain("(edited)");
    expect(first.get(".comment-body").html()).toContain(
      "<strong>comment</strong>",
    );
    // user id is the fallback when no user name is present
    expect(wrapper.get("#comment-c2").text()).toContain("u2");
    expect(wrapper.get("#comment-c2").text()).not.toContain("(edited)");
  });

  it("gates edit/delete actions on permissions and emits actions", async () => {
    const wrapper = mountThread({ showLinkCopy: true });
    const first = wrapper.get("#comment-c1");
    expect(first.find('[aria-label="Copy link to comment"]').exists()).toBe(
      true,
    );
    expect(first.find('[aria-label="Edit comment"]').exists()).toBe(true);
    expect(first.find('[aria-label="Delete comment"]').exists()).toBe(true);

    await first.get('[aria-label="Copy link to comment"]').trigger("click");
    expect(wrapper.emitted("copy-link")?.[0]).toEqual(["c1"]);
    await first.get('[aria-label="Delete comment"]').trigger("click");
    expect(wrapper.emitted("delete")?.[0]).toEqual(["c1"]);

    const readOnly = mountThread({
      canManageComment: () => false,
      showLinkCopy: false,
    });
    expect(readOnly.find('[aria-label="Edit comment"]').exists()).toBe(false);
    expect(readOnly.find('[aria-label="Delete comment"]').exists()).toBe(false);
    expect(
      readOnly.find('[aria-label="Copy link to comment"]').exists(),
    ).toBe(false);
  });

  it("restores add drafts, emits add with a completion callback and discards", async () => {
    localStorage.setItem("planner.commentDraft.task.t1", "saved draft");
    const wrapper = mountThread();
    const input = wrapper.get("form.add-comment .composer-input");
    expect((input.element as HTMLTextAreaElement).value).toBe("saved draft");

    await wrapper.get("form.add-comment").trigger("submit");
    const addCall = wrapper.emitted("add")?.[0];
    expect(addCall?.[0]).toBe("saved draft");
    const onSuccess = addCall?.[1] as () => void;
    onSuccess();
    await nextTick();
    expect((input.element as HTMLTextAreaElement).value).toBe("");
    expect(localStorage.getItem("planner.commentDraft.task.t1")).toBeNull();

    await input.setValue("fresh text");
    expect(wrapper.find("form.add-comment .secondary.small-btn").exists()).toBe(
      true,
    );
    await wrapper.get("form.add-comment").trigger("submit");
    expect(wrapper.emitted("add")?.[1]?.[0]).toBe("fresh text");
    expect(wrapper.emitted("add")?.[1]?.[1]).toBeTypeOf("function");
  });

  it("discards an add draft", async () => {
    const wrapper = mountThread();
    const input = wrapper.get("form.add-comment .composer-input");
    await input.setValue("drop me");
    expect(localStorage.getItem("planner.commentDraft.task.t1")).toBeNull();
    await wrapper
      .findAll("form.add-comment button")
      .find((b) => b.text() === "Discard")!
      .trigger("click");
    expect((input.element as HTMLTextAreaElement).value).toBe("");
  });

  it("loads edit drafts, saves through parent callback and clears on cancel", async () => {
    const wrapper = mountThread();
    const comment = wrapper.get("#comment-c1");
    await comment.get('[aria-label="Edit comment"]').trigger("click");
    let editForm = wrapper.get("#comment-c1 .comment-edit-form");
    expect((editForm.get(".composer-input").element as HTMLTextAreaElement).value).toBe(
      "First **comment**",
    );

    await editForm.get(".composer-input").setValue("Updated comment");
    await editForm
      .findAll("button")
      .find((b) => b.text() === "Save")!
      .trigger("click");
    const saveCall = wrapper.emitted("save-edit")?.[0];
    expect(saveCall?.[0]).toBe("c1");
    expect(saveCall?.[1]).toBe("Updated comment");
    (saveCall?.[2] as () => void)();
    await nextTick();
    expect(wrapper.find("#comment-c1 .comment-edit-form").exists()).toBe(false);
    expect(
      localStorage.getItem("planner.commentDraft.task.t1.edit.c1"),
    ).toBeNull();

    localStorage.setItem(
      "planner.commentDraft.task.t1.edit.c2",
      "restored edit draft",
    );
    await wrapper
      .get("#comment-c2")
      .get('[aria-label="Edit comment"]')
      .trigger("click");
    editForm = wrapper.get("#comment-c2 .comment-edit-form");
    expect((editForm.get(".composer-input").element as HTMLTextAreaElement).value).toBe(
      "restored edit draft",
    );
    await editForm
      .findAll("button")
      .find((b) => b.text() === "Cancel")!
      .trigger("click");
    expect(wrapper.emitted("cancel-edit")?.[0]).toEqual(["c2"]);
    expect(
      localStorage.getItem("planner.commentDraft.task.t1.edit.c2"),
    ).toBeNull();
    expect(wrapper.find("#comment-c2 .comment-edit-form").exists()).toBe(false);
  });

  it("truncates long threads behind a show-earlier expander", async () => {
    const wrapper = mountThread({ truncate: true, visibleLimit: 2 });
    expect(wrapper.findAll(".comment")).toHaveLength(2);
    expect(wrapper.text()).not.toContain("First **comment**");
    const showEarlier = wrapper.get(".show-earlier-btn");
    expect(showEarlier.text()).toContain("Show 1 earlier comments");
    await showEarlier.trigger("click");
    expect(wrapper.findAll(".comment")).toHaveLength(3);
    expect(wrapper.find(".show-earlier-btn").exists()).toBe(false);
  });

  it("expands the thread and highlights the deep-linked comment", () => {
    const wrapper = mountThread({
      truncate: true,
      visibleLimit: 2,
      highlightId: "c1",
    });
    expect(wrapper.findAll(".comment")).toHaveLength(3);
    expect(wrapper.get("#comment-c1").classes()).toContain("comment-highlight");
    expect(wrapper.find(".show-earlier-btn").exists()).toBe(false);
  });

  it("detects overflowing comments and toggles expansion", async () => {
    const originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get: () => 200,
    });
    try {
      const wrapper = mountThread({ truncate: true, visibleLimit: 20 });
      await flushPromises();
      const first = wrapper.get("#comment-c1");
      expect(first.find(".comment-body").classes()).toContain("is-truncated");
      expect(observerInstances).toHaveLength(1);
      const expandButton = first.get('[aria-label="Expand comment"]');
      await expandButton.trigger("click");
      expect(first.find(".comment-body").classes()).not.toContain(
        "is-truncated",
      );
      expect(first.text()).toContain("Show less");
      await first
        .findAll("button")
        .find((b) => b.text() === "Show less")!
        .trigger("click");
      expect(first.find(".comment-body").classes()).toContain("is-truncated");
      expect(first.text()).toContain("Show more");
      wrapper.unmount();
      expect(observerInstances[0]!.observed).toHaveLength(0);
    } finally {
      if (originalScrollHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "scrollHeight",
          originalScrollHeight,
        );
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)
          .scrollHeight;
      }
    }
  });

  it("resets per-record state when the draft scope changes", async () => {
    localStorage.setItem("planner.commentDraft.task.t1", "one");
    localStorage.setItem("planner.commentDraft.note.n2", "two");
    const wrapper = mountThread({
      truncate: true,
      visibleLimit: 2,
      draftScope: "task.t1",
    });
    await wrapper.get(".show-earlier-btn").trigger("click");
    expect(wrapper.findAll(".comment")).toHaveLength(3);
    await wrapper
      .get("#comment-c1")
      .get('[aria-label="Edit comment"]')
      .trigger("click");
    expect(wrapper.find("#comment-c1 .comment-edit-form").exists()).toBe(true);

    await wrapper.setProps({ draftScope: "note.n2" });
    await nextTick();
    expect(wrapper.findAll(".comment")).toHaveLength(2);
    expect(wrapper.find(".comment-edit-form").exists()).toBe(false);
    expect(
      (wrapper.get("form.add-comment .composer-input").element as HTMLTextAreaElement).value,
    ).toBe("two");
  });
});
