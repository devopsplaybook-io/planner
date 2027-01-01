// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Token contract consumed by common-web's LoginWithCodeCard,
// AuthorizeDeviceCard and LoginCodeInput (README "Theming and non-layer
// hosts"). Planner imports those SFCs directly, so it must define every
// token they read or they fall back to light-only values.
const CONSUMED_TOKENS = [
  "--color-surface",
  "--color-surface-raised",
  "--color-text",
  "--color-text-muted",
  "--color-border",
  "--color-primary",
  "--color-primary-hover",
  "--color-on-primary",
  "--color-warning",
  "--color-error",
  "--color-danger",
  "--color-success",
  "--space-xs",
  "--space-sm",
  "--space-base",
  "--space-md",
  "--space-lg",
  "--space-xl",
];

const SOFT_TOKENS = [
  "--color-success-soft",
  "--color-success-on-soft",
  "--color-warning-soft",
  "--color-warning-on-soft",
  "--color-danger-soft",
  "--color-danger-on-soft",
];

// Variables set at runtime (JS style binding or inline style attribute), so
// they are intentionally absent from tokens.css.
const RUNTIME_TOKENS = new Set([
  "--app-height",
  "--status-color",
  "--status-contrast",
  "--accent-width",
  "--depth",
]);

const css = readFileSync(
  fileURLToPath(new URL("../assets/css/tokens.css", import.meta.url)),
  "utf8",
);

function rootBlock(source: string): string {
  const match = source.match(/:root\s*\{([^}]*)\}/);
  if (!match?.[1]) throw new Error(":root block not found in tokens.css");
  return match[1];
}

function declarationCount(source: string, token: string): number {
  return source.match(new RegExp(`${token}\\s*:`, "g"))?.length ?? 0;
}

const root = rootBlock(css);
const definedTokens = new Set(
  [...css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((match) => match[1]),
);

const SOURCE_EXTENSIONS = [".vue", ".css", ".ts", ".js"];
const SKIP_DIRS = new Set([
  "node_modules",
  ".nuxt",
  ".output",
  "dist",
  ".git",
  "public",
]);
const webRoot = fileURLToPath(new URL("..", import.meta.url));

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, out);
      continue;
    }
    if (name.endsWith(".spec.ts")) continue;
    if (SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function usedVarTokens(): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const file of collectSourceFiles(webRoot)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/var\((--[a-zA-Z0-9-]+)/g)) {
      const token = match[1]!;
      if (!used.has(token)) used.set(token, new Set());
      used.get(token)!.add(relative(webRoot, file));
    }
  }
  return used;
}

describe("Planner theme token contract", () => {
  it.each(CONSUMED_TOKENS)("defines %s in :root", (token) => {
    expect(root).toMatch(new RegExp(`${token}\\s*:`));
  });

  it("aliases the shared components' tokens onto Planner's palette", () => {
    expect(root).toMatch(
      /--color-surface-raised:\s*var\(--color-surface-hover\)/,
    );
    expect(root).toMatch(/--color-error:\s*var\(--color-danger\)/);
    expect(root).toMatch(/--space-base:\s*var\(--space-md\)/);
  });

  it("re-declares the aliased base tokens so they resolve per theme", () => {
    // --color-surface-hover and --color-danger live in :root and both dark
    // blocks, so the aliases above follow light/dark automatically.
    expect(
      declarationCount(css, "--color-surface-hover"),
    ).toBeGreaterThanOrEqual(2);
    expect(declarationCount(css, "--color-danger")).toBeGreaterThanOrEqual(2);
  });

  it.each(SOFT_TOKENS)(
    "defines %s in :root and both dark blocks",
    (token) => {
      expect(root).toMatch(new RegExp(`${token}\\s*:`));
      expect(declarationCount(css, token)).toBeGreaterThanOrEqual(3);
    },
  );

  it("does not define --color-on-warning (warnings are --color-text callouts)", () => {
    expect(root).not.toMatch(/--color-on-warning\s*:/);
  });

  it("defines every var(--token) used anywhere in planner-web source", () => {
    const missing: string[] = [];
    for (const [token, files] of usedVarTokens()) {
      if (definedTokens.has(token) || RUNTIME_TOKENS.has(token)) continue;
      missing.push(`${token} (${[...files].join(", ")})`);
    }
    expect(missing).toEqual([]);
  });
});
