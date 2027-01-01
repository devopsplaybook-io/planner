// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import ProjectCard from "./ProjectCard.vue";

const project = {
  id: "p1",
  name: "Work/Home",
  description: "Family projects",
  isDefault: true,
  archived: true,
  visibility: "restricted",
  statuses: ["To Do", "Done"],
};

describe("ProjectCard", () => {
  it("renders the full path at the root and badges/description/status count", async () => {
    const wrapper = mount(ProjectCard, { props: { project, depth: 0 } });
    const title = wrapper.get(".item-title");
    expect(title.text()).toBe("Work / Home");
    expect(title.attributes("title")).toBe("Work / Home");
    expect(wrapper.find(".badge-archived").exists()).toBe(true);
    expect(wrapper.find(".badge-restricted").exists()).toBe(true);
    expect(wrapper.text()).toContain("Default");
    expect(wrapper.get(".card-desc").text()).toBe("Family projects");
    expect(wrapper.get(".status-count").text()).toContain("2 statuses");

    await wrapper.trigger("click");
    expect(wrapper.emitted("click")?.[0]).toEqual([project]);
  });

  it("shows only the leaf name inside the tree and hides empty description", () => {
    const wrapper = mount(ProjectCard, {
      props: {
        project: {
          ...project,
          description: "",
          isDefault: false,
          archived: false,
          visibility: "public",
          statuses: [],
        },
        depth: 1,
      },
    });
    expect(wrapper.get(".item-title").text()).toBe("Home");
    expect(wrapper.find(".card-desc").exists()).toBe(false);
    expect(wrapper.find(".badge").exists()).toBe(false);
    expect(wrapper.get(".status-count").text()).toContain("0 statuses");
  });
});
