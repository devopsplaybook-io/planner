import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useCommandPaletteStore } from "./commandPalette";

describe("command palette store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("opens and closes the palette", () => {
    const store = useCommandPaletteStore();
    expect(store.open).toBe(false);
    store.openPalette();
    expect(store.open).toBe(true);
    store.closePalette();
    expect(store.open).toBe(false);
  });
});
