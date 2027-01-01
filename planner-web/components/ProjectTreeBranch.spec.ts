// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import ProjectCard from "./ProjectCard.vue";
import ProjectTreeBranch from "./ProjectTreeBranch.vue";

const node = {
  depth: 0,
  orphan: false,
  project: { id: "p1", name: "Work", archived: false },
  children: [
    {
      depth: 1,
      orphan: true,
      project: { id: "p2", name: "Work/Home", archived: false },
      children: [
        {
          depth: 2,
          orphan: false,
          project: { id: "p3", name: "Work/Home/School", archived: false },
          children: [],
        },
      ],
    },
  ],
};

describe("ProjectTreeBranch", () => {
  it("renders the hierarchy recursively with orphan warnings", async () => {
    const wrapper = mount(ProjectTreeBranch, {
      props: { node },
      global: { components: { ProjectTreeBranch, ProjectCard } },
    });
    expect(wrapper.findAll(".project-card")).toHaveLength(3);
    expect(wrapper.findAll(".tree-branch.has-children")).toHaveLength(2);
    expect(wrapper.findAll(".orphan-warning")).toHaveLength(1);
    expect(wrapper.text()).toContain("School");

    await wrapper.findAll(".project-card")[0]!.trigger("click");
    await wrapper.findAll(".project-card")[2]!.trigger("click");
    expect(wrapper.emitted("open")).toEqual([["p1"], ["p3"]]);
  });

  it("renders a leaf without child group", () => {
    const wrapper = mount(ProjectTreeBranch, {
      props: {
        node: {
          depth: 0,
          orphan: false,
          project: { id: "p1", name: "Work", archived: false },
          children: [],
        },
      },
      global: { components: { ProjectTreeBranch, ProjectCard } },
    });
    expect(wrapper.find(".child-group").exists()).toBe(false);
    expect(wrapper.find(".has-children").exists()).toBe(false);
  });
});
