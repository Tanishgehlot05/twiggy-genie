import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: { include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"], maxWorkers: 2, testTimeout: 30_000, hookTimeout: 60_000, env: { PGLITE_DIR: "memory", MODEL_START_TIMEOUT_MS: "1000" } },
});
