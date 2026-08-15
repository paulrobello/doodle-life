import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["apps/**/*.test.{ts,tsx}", "packages/**/*.test.ts"],
    maxWorkers: 4,
    restoreMocks: true,
  },
});
