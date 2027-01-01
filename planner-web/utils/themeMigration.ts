import { BrowserStorage } from "@devopsplaybook.io/common-web/services/BrowserStorage";
import { THEME_KEY } from "@devopsplaybook.io/common-web/composables/theme";

export const LEGACY_THEME_KEY = "theme";
export const LEGACY_THEME_MIGRATION_SCRIPT_KEY = "planner-legacy-theme-migration";

// Runs synchronously in <head> before common-web's theme init script so a
// stored legacy preference still wins over the OS scheme at first paint.
export const LEGACY_THEME_MIGRATION_SCRIPT = `(function () {
  try {
    var legacy = localStorage.getItem(${JSON.stringify(LEGACY_THEME_KEY)});
    if (legacy === null) return;
    if ((legacy === "light" || legacy === "dark") && localStorage.getItem(${JSON.stringify(THEME_KEY)}) === null) {
      localStorage.setItem(${JSON.stringify(THEME_KEY)}, legacy);
    }
    localStorage.removeItem(${JSON.stringify(LEGACY_THEME_KEY)});
  } catch (error) {
    /* localStorage unavailable (privacy mode) */
  }
})();`;

export interface LegacyThemeMigrationScriptEntry {
  [key: `data-${string}`]: string;
  key: string;
  innerHTML: string;
  nonce?: string;
}

export function legacyThemeMigrationScriptEntry(
  nonce?: string,
): LegacyThemeMigrationScriptEntry {
  return nonce
    ? {
        key: LEGACY_THEME_MIGRATION_SCRIPT_KEY,
        innerHTML: LEGACY_THEME_MIGRATION_SCRIPT,
        nonce,
      }
    : {
        key: LEGACY_THEME_MIGRATION_SCRIPT_KEY,
        innerHTML: LEGACY_THEME_MIGRATION_SCRIPT,
      };
}

/**
 * Runtime fallback for the prepaint migration (blocked-storage edge cases or
 * when the inline script did not run). Prefers an existing UI_THEME value and
 * always clears the legacy key.
 */
export function migrateLegacyThemePreference(): void {
  const legacy = BrowserStorage.get(LEGACY_THEME_KEY);
  if (legacy === null) return;
  if (
    (legacy === "light" || legacy === "dark") &&
    BrowserStorage.get(THEME_KEY) === null
  ) {
    BrowserStorage.set(THEME_KEY, legacy);
  }
  BrowserStorage.remove(LEGACY_THEME_KEY);
}
