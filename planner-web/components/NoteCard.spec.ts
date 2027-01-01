// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import NoteCard from "./NoteCard.vue";

describe("NoteCard", () => {
  it("renders note metadata, truncated description, labels and comment count", async () => {
    const note = {
      id: "n1",
      title: "Meeting notes",
      description: "x".repeat(300),
      labels: ["work", "urgent"],
      comments: [{ id: "c1" }, { id: "c2" }],
      dateCreated: "2027-01-01T10:00:00.000Z",
    };
    const wrapper = mount(NoteCard, { props: { note } });
    expect(wrapper.get(".item-title").text()).toBe("Meeting notes");
    expect(wrapper.find(".card-date").exists()).toBe(true);
    expect(wrapper.get(".card-desc").text()).toBe(`${"x".repeat(240)}...`);
    expect(wrapper.findAll(".label-tag").map((el) => el.text())).toEqual([
      "work",
      "urgent",
    ]);
    expect(wrapper.get(".comment-count").text()).toContain("2");

    await wrapper.trigger("click");
    expect(wrapper.emitted("click")?.[0]).toEqual([note]);
  });

  it("omits description and footer when empty and keeps short descriptions", () => {
    const wrapper = mount(NoteCard, {
      props: {
        note: {
          id: "n2",
          title: "Short",
          description: "Short body",
          labels: [],
          comments: [],
          dateCreated: "",
        },
      },
    });
    expect(wrapper.get(".card-desc").text()).toBe("Short body");
    expect(wrapper.get(".card-date").text()).toBe("");
    expect(wrapper.find("footer").exists()).toBe(false);
  });
});
