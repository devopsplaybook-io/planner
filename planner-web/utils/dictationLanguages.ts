export const LANGUAGE_LABELS: Record<string, string> = {
  auto: "Automatic detection",
  en: "English",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
};

export function languageLabel(code: string): string {
  return LANGUAGE_LABELS[code] || String(code ?? "").toUpperCase();
}
