import { describe, expect, it } from "vitest";
import { readableTextColor } from "./statusColor";

describe("readableTextColor", () => {
  it("returns dark text on light fills", () => {
    expect(readableTextColor("#ffffff")).toBe("#1f2937");
    expect(readableTextColor("#fde68a")).toBe("#1f2937");
  });

  it("returns light text on dark fills", () => {
    expect(readableTextColor("#000000")).toBe("#ffffff");
    expect(readableTextColor("#1d4ed8")).toBe("#ffffff");
  });

  it("falls back to light text for missing or invalid colors", () => {
    expect(readableTextColor("")).toBe("#ffffff");
    expect(readableTextColor("not-a-color")).toBe("#ffffff");
    expect(readableTextColor("#fff")).toBe("#ffffff");
    expect(readableTextColor(" #FFFFFF ")).toBe("#1f2937");
  });
});
