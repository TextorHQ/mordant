import { defineConfig } from "vitest/config";

export default defineConfig({ test: { env: { MORDANT_EMBEDDER: "fake" }, include: ["test/**/*.test.ts", "evals/**/*.test.ts"] } });
