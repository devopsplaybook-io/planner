import { describe, expect, it } from "vitest";
import { isCommandPaletteShortcut } from "./shortcuts";

describe("isCommandPaletteShortcut", () => {
  it("matches unmodified Ctrl+K and Cmd+K", () => {
    expect(isCommandPaletteShortcut({ key: "k", ctrlKey: true })).toBe(true);
    expect(isCommandPaletteShortcut({ key: "K", metaKey: true })).toBe(true);
  });

  it("rejects plain K and missing modifiers", () => {
    expect(isCommandPaletteShortcut({ key: "k" })).toBe(false);
    expect(isCommandPaletteShortcut({ key: "j", ctrlKey: true })).toBe(false);
  });

  it("rejects modified chords, repeats and AltGr", () => {
    expect(
      isCommandPaletteShortcut({ key: "k", ctrlKey: true, shiftKey: true }),
    ).toBe(false);
    expect(
      isCommandPaletteShortcut({ key: "k", ctrlKey: true, altKey: true }),
    ).toBe(false);
    expect(
      isCommandPaletteShortcut({ key: "k", ctrlKey: true, repeat: true }),
    ).toBe(false);
  });
});
