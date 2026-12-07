import path from "node:path";
import { defineConfig } from "vitest/config";

const rootDir = path.resolve(__dirname, "..");

/** L1: the editor mounted as the native app runs it, over a stand-in host (tests/l1/README.md). */
export default defineConfig({
  root: rootDir,
  resolve: { alias: { "@": path.resolve(rootDir, "apps/web/src") } },
  oxc: { jsx: { runtime: "automatic", development: false } },
  test: { environment: "node", include: ["tests/l1/**/*.l1.ts"], setupFiles: ["tests/l1/setup.ts"], testTimeout: 120000, hookTimeout: 120000, maxWorkers: 2, env: { NODE_ENV: "production", LAYERLING_FREEZE_DOCUMENT: "1", LAYERLING_L1_TEST: "1" } },
});
