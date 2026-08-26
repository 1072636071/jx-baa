import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Playwright specs live under tests/e2e and run via `pnpm e2e`.
    include: ["tests/unit/**/*.test.ts"],
  },
});
