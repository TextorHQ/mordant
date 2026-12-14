import { join } from "node:path";
import { z } from "zod";

/** Small (34 MB at 8 bits), 384 dimensions, and the best retrieval score of the small open models we measured. */
export const DEFAULT_EMBEDDING_MODEL = "Xenova/bge-small-en-v1.5";
export const DEFAULT_EMBEDDING_REVISION = "ea104dacec62c0de699686887e3f920caeb4f3e3";

const Env = z.object({
  PORT: z.coerce.number().int().default(8080),
  DATA_DIR: z.string().default("./data"),
  /**
   * The Claude model that pulls ideas out of an episode right away, such as "claude-opus-5-5". Unset, no episode
   * leaves the server and a connected agent consolidates. The key is read from ANTHROPIC_API_KEY.
   */
  MORDANT_CONSOLIDATOR_MODEL: z.string().min(1).optional(),
  /**
   * How a memory's meaning becomes a vector. `local` runs a small open model on this machine through transformers.js
   * and downloads its weights once; `fake` is a deterministic stand-in for tests; `off` makes no vectors.
   */
  MORDANT_EMBEDDER: z.enum(["local", "fake", "off"]).default("local"),
  /** The Hugging Face model the local embedder runs. It must output 384 numbers per text. */
  MORDANT_EMBEDDING_MODEL: z.string().min(1).default(DEFAULT_EMBEDDING_MODEL),
  /** The exact commit of that model. The default model is pinned; another model follows `main` unless this names a commit. */
  MORDANT_EMBEDDING_REVISION: z.string().min(1).optional(),
  /** Where the weights are kept. Default: DATA_DIR/models. */
  MORDANT_MODELS_DIR: z.string().min(1).optional(),
  /** Keeps each vector by the hash of its text in this folder, so a scripted run derives the same vectors again without the model. */
  MORDANT_EMBEDDING_CACHE_DIR: z.string().min(1).optional(),
  /** The largest file a memory can hold, in megabytes. Files are kept in DATA_DIR/media. */
  MORDANT_MEDIA_MAX_MB: z.coerce.number().int().min(1).max(1024).default(25),
  /**
   * Set by the `mordant` command for a copy on a person's own machine. It listens on this machine only,
   * makes its owner by itself, and keeps a record of the running server in DATA_DIR.
   */
  MORDANT_LOCAL: z.literal("1").optional(),
  /** A local copy stops after this many minutes with no request. 0 keeps it running. */
  MORDANT_IDLE_MINUTES: z.coerce.number().min(0).default(30),
  /**
   * For an app that starts a local copy as its child. It trades this secret for an owner session at
   * POST /v1/auth/bootstrap. Local mode only, and at least 32 characters. See docs/child-process.md.
   */
  MORDANT_BOOTSTRAP_SECRET: z.string().min(32, "MORDANT_BOOTSTRAP_SECRET must be at least 32 characters").optional(),
});

export type Config = {
  port: number;
  dataDir: string;
  consolidatorModel: string | undefined;
  mediaMaxBytes: number;
  embedding: { provider: "local" | "fake" | "off"; model: string; revision: string; modelsDir: string; cacheDir: string | undefined };
  /** Present on a copy that serves one person on their own machine. */
  local: { idleMinutes: number; bootstrapSecret: string | undefined } | undefined;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  if (e.MORDANT_BOOTSTRAP_SECRET && !e.MORDANT_LOCAL) throw new Error("MORDANT_BOOTSTRAP_SECRET works only in local mode");
  return {
    port: e.PORT,
    dataDir: e.DATA_DIR,
    consolidatorModel: e.MORDANT_CONSOLIDATOR_MODEL,
    mediaMaxBytes: e.MORDANT_MEDIA_MAX_MB * 1024 * 1024,
    embedding: {
      provider: e.MORDANT_EMBEDDER,
      model: e.MORDANT_EMBEDDING_MODEL,
      revision: e.MORDANT_EMBEDDING_REVISION ?? (e.MORDANT_EMBEDDING_MODEL === DEFAULT_EMBEDDING_MODEL ? DEFAULT_EMBEDDING_REVISION : "main"),
      modelsDir: e.MORDANT_MODELS_DIR ?? join(e.DATA_DIR, "models"),
      cacheDir: e.MORDANT_EMBEDDING_CACHE_DIR,
    },
    local: e.MORDANT_LOCAL ? { idleMinutes: e.MORDANT_IDLE_MINUTES, bootstrapSecret: e.MORDANT_BOOTSTRAP_SECRET } : undefined,
  };
}
