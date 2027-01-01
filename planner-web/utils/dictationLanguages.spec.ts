import { describe, expect, it } from "vitest";
import { LANGUAGE_LABELS, languageLabel } from "./dictationLanguages";

describe("dictationLanguages", () => {
  it("exposes the shared language label map", () => {
    expect(LANGUAGE_LABELS.auto).toBe("Automatic detection");
    expect(LANGUAGE_LABELS.en).toBe("English");
    expect(LANGUAGE_LABELS.fr).toBe("French");
  });

  it("resolves known labels and uppercases unknown codes", () => {
    expect(languageLabel("de")).toBe("German");
    expect(languageLabel("xx")).toBe("XX");
    expect(languageLabel("")).toBe("");
  });
});
