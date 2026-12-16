import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

// The date/day-group tests exercise a positive-UTC-offset zone. Set it in the
// main process, before any worker starts: Vitest's `test.env` TZ does not
// change Date in the threads/vmThreads pools (see Vitest "Common Errors").
process.env.TZ = "Europe/Paris";

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: "jsdom",
    setupFiles: ["tests/setup.ts"],
    // common-web is published as raw sources that import their own .vue files;
    // it must go through Vite's transform pipeline in tests too.
    server: {
      deps: {
        inline: ["@devopsplaybook.io/common-web"],
      },
    },
  },
});
