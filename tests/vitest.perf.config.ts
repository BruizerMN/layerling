import path from "node:path";
import { defineConfig } from "vitest/config";

const rootDir = path.resolve(__dirname, "..");

export default defineConfig({
  root: rootDir,
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "apps/web/src"),
    },
  },
  // The web tsconfig keeps JSX for Next ("preserve"); a test that reaches a component needs it compiled.
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    environment: "node",
    include: ["tests/perf/**/*.perf.ts"],
    testTimeout: 120000,
    hookTimeout: 120000,
  },
});
