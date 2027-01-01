// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LEGACY_THEME_KEY,
  LEGACY_THEME_MIGRATION_SCRIPT,
  LEGACY_THEME_MIGRATION_SCRIPT_KEY,
  legacyThemeMigrationScriptEntry,
  migrateLegacyThemePreference,
} from "./themeMigration";

function runInlineScript(): void {
  new Function(LEGACY_THEME_MIGRATION_SCRIPT)();
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("legacy theme migration inline script", () => {
  it("copies a legacy light/dark preference to UI_THEME and removes theme", () => {
    localStorage.setItem(LEGACY_THEME_KEY, "dark");
    runInlineScript();
    expect(localStorage.getItem("UI_THEME")).toBe("dark");
    expect(localStorage.getItem(LEGACY_THEME_KEY)).toBeNull();
  });

  it("does not overwrite an existing UI_THEME preference", () => {
    localStorage.setItem("UI_THEME", "light");
    localStorage.setItem(LEGACY_THEME_KEY, "dark");
    runInlineScript();
    expect(localStorage.getItem("UI_THEME")).toBe("light");
    expect(localStorage.getItem(LEGACY_THEME_KEY)).toBeNull();
  });

  it("drops a legacy system value without setting UI_THEME", () => {
    localStorage.setItem(LEGACY_THEME_KEY, "system");
    runInlineScript();
    expect(localStorage.getItem("UI_THEME")).toBeNull();
    expect(localStorage.getItem(LEGACY_THEME_KEY)).toBeNull();
  });

  it("ignores invalid legacy values", () => {
    localStorage.setItem(LEGACY_THEME_KEY, "purple");
    runInlineScript();
    expect(localStorage.getItem("UI_THEME")).toBeNull();
    expect(localStorage.getItem(LEGACY_THEME_KEY)).toBeNull();
  });

  it("swallows storage errors", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(() => runInlineScript()).not.toThrow();
    } finally {
      Storage.prototype.getItem = original;
    }
  });

  it("exposes a Nuxt script entry with an optional nonce", () => {
    expect(legacyThemeMigrationScriptEntry()).toMatchObject({
      key: LEGACY_THEME_MIGRATION_SCRIPT_KEY,
      innerHTML: LEGACY_THEME_MIGRATION_SCRIPT,
    });
    expect(legacyThemeMigrationScriptEntry("abc").nonce).toBe("abc");
  });
});

describe("migrateLegacyThemePreference runtime fallback", () => {
  it("migrates a legacy dark preference", () => {
    localStorage.setItem(LEGACY_THEME_KEY, "dark");
    migrateLegacyThemePreference();
    expect(localStorage.getItem("UI_THEME")).toBe("dark");
    expect(localStorage.getItem(LEGACY_THEME_KEY)).toBeNull();
  });

  it("keeps an existing UI_THEME preference", () => {
    localStorage.setItem("UI_THEME", "light");
    localStorage.setItem(LEGACY_THEME_KEY, "dark");
    migrateLegacyThemePreference();
    expect(localStorage.getItem("UI_THEME")).toBe("light");
  });

  it("is a no-op when no legacy value exists", () => {
    migrateLegacyThemePreference();
    expect(localStorage.getItem("UI_THEME")).toBeNull();
  });
});
