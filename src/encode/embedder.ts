import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_EMBEDDING_MODEL, DEFAULT_EMBEDDING_REVISION, type Config } from "../config.js";

/** The width of every stored vector. It is also the width of the `vector(384)` column. */
export const DIMS = 384;

/**
 * Names the exact model that made a vector: id, commit and precision. Two vectors are comparable only if their
 * ModelIds are equal, so it is a brand a query takes from its own embedding, never a free string.
 */
export type ModelId = string & { readonly __brand: "ModelId" };

/**
 * Names what a vector was made from, beside the model that made it. Bump it when `embeddingText` changes what goes
 * into the text. The queue is keyed by `(memory_id, model)`, so a new recipe reads as a new model and re-embeds
 * every memory, with no content hash to compute for the whole store on each pass.
 */
export const EMBEDDING_RECIPE = "r1";

/** A unit vector and the model that made it. */
/** A unit vector, the model that made it, and that model's floor when one was measured. */
export type Embedding = { model: ModelId; vector: Float32Array; floor?: number };

/** Turns text into vectors of `DIMS` numbers with length 1, so a dot product is the cosine. */
export interface Embedder {
  readonly model: ModelId;
  /** True while the first call is still loading the model, which can mean a download that cannot be stopped. */
  readonly loading?: boolean;
  /** False until the model has loaded. An embedder with nothing to load leaves it out. */
  readonly loaded?: boolean;
  /**
   * The cosine two unrelated texts reach under this model: the 99th percentile of pairs drawn from different files of
   * docs/ (`evals/embedding/floor.ts`). Recall by meaning passes only a memory closer than this, so a question about
   * nothing the store holds brings back nothing by meaning. Left out for a model nobody measured, which passes all.
   */
  readonly floor?: number;
  /** Starts loading the model in the background when that needs no download. An embedder with nothing to load leaves it out. */
  warm?(): void;
  embed(texts: string[]): Promise<Float32Array[]>;
}

/** The embedding runtime is not installed or cannot load on this machine. Embeddings stay off, and nothing else does. */
export class EmbeddingRuntimeUnavailable extends Error {
  constructor(cause: unknown) {
    super(`the embedding runtime is not installed or cannot load (${cause instanceof Error ? cause.message : cause})`, { cause });
  }
}

/**
 * What a memory is embedded from: its gist, then its cues, each on its own line in a fixed order. The caller leaves
 * out the cues the server wrote itself, because a word like "private" would pull a whole channel together.
 */
export function embeddingText(gist: string, cues: readonly string[]): string {
  return [gist.trim(), ...[...cues].sort()].join("\n");
}

/** The key of a vector in the cache and in `memory_embedding.content_hash`. */
export const contentHash = (model: ModelId, text: string) => createHash("sha256").update(model).update("\0").update(text).digest("hex");

/**
 * A stand-in for tests: each word is hashed into a few dimensions, so texts that share words are close and the
 * same text always gives the same vector, on any machine. It knows nothing about meaning.
 */
export function fakeEmbedder(): Embedder {
  const model = `fake-hashed-words@1:${EMBEDDING_RECIPE}` as ModelId;
  return {
    model,
    // Measured: p99 0.481 over 4,000 pairs. Words the two texts share, "the" and "of" included, lift this model's cosine.
    floor: 0.48,
    async embed(texts) {
      return texts.map((text) => {
        const v = new Float32Array(DIMS);
        for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
          const h = createHash("sha256").update(word).digest();
          for (let i = 0; i < 3; i++) v[h.readUInt16BE(i * 2) % DIMS]! += h[6 + i]! & 1 ? 1 : -1;
        }
        return unit(v, text);
      });
    },
  };
}

function unit(v: Float32Array, text: string): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  // A text with no words still needs a direction, so it takes one from its own hash.
  if (!n) return unit(Float32Array.from({ length: DIMS }, (_, i) => createHash("sha256").update(`${i}\0${text}`).digest()[0]! - 127.5), text);
  const s = 1 / Math.sqrt(n);
  return v.map((x) => x * s);
}

/**
 * The local model, through transformers.js. The library and the weights load on the first call: the weights come from
 * Hugging Face once, into `modelsDir`, and after that nothing leaves the machine. `notice` is told what is happening
 * before a download starts and when it ends, so a person is not left looking at a stalled command.
 */
export function localEmbedder(
  c: Config["embedding"],
  notice: (message: string) => void = (m) => console.error(m),
  // The runtime is an optional dependency, so it is imported on demand and its absence is a state, not a crash.
  importRuntime: () => Promise<typeof import("@huggingface/transformers")> = () => import("@huggingface/transformers"),
): Embedder {
  const model = `${c.model}@${c.revision}:q8:${EMBEDDING_RECIPE}` as ModelId;
  let ready: Promise<(texts: string[]) => Promise<Float32Array[]>> | undefined;
  let loading = false;
  let loaded = false;
  // Where transformers.js keeps the weights: a revision other than main has a folder of its own.
  const weights = join(c.modelsDir, c.model, ...(c.revision === "main" ? [] : [c.revision]), "onnx", "model_quantized.onnx");
  const load = async (localOnly: boolean) => {
    const { pipeline, env } = await importRuntime().catch((err) => Promise.reject(new EmbeddingRuntimeUnavailable(err)));
    env.cacheDir = c.modelsDir;
    env.allowLocalModels = false;
    let announced = false;
    const files = new Map<string, number>();
    const extractor = await pipeline("feature-extraction", c.model, {
      revision: c.revision,
      dtype: "q8",
      local_files_only: localOnly,
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== "progress" || !p.file || !p.total) return;
        files.set(p.file, p.total);
        if (!announced) {
          announced = true;
          notice(`Mordant: downloading the embedding model ${c.model} (about 34 MB, once) to ${c.modelsDir}. Nothing else leaves this machine.`);
        }
      },
    });
    if (announced) notice("Mordant: the embedding model is ready.");
    loaded = true;
    return async (texts: string[]) => {
      const out = await extractor(texts, { pooling: "mean", normalize: true });
      const [n, width] = out.dims as [number, number];
      if (width !== DIMS) throw new Error(`${c.model} makes ${width} numbers per text, and Mordant stores ${DIMS}`);
      return Array.from({ length: n }, (_, i) => Float32Array.from((out.data as Float32Array).subarray(i * width, (i + 1) * width)));
    };
  };
  /** Loads once. `localOnly` never downloads. A failed load is not kept, so a later call tries the download again. */
  const start = (localOnly: boolean) => {
    loading = true;
    ready = load(localOnly)
      .catch((err) => ((ready = undefined), Promise.reject(err)))
      .finally(() => (loading = false));
    return ready;
  };
  return {
    model,
    // Measured for the pinned default only: p99 0.662 over 4,000 pairs. Any other model passes every memory.
    ...(c.model === DEFAULT_EMBEDDING_MODEL && c.revision === DEFAULT_EMBEDDING_REVISION ? { floor: 0.66 } : {}),
    get loading() {
      return loading;
    },
    get loaded() {
      return loaded;
    },
    warm: () => {
      if (!ready && existsSync(weights)) start(true).catch(() => {});
    },
    embed: async (texts) => (await (ready ?? start(false)))(texts),
  };
}

/**
 * Keeps each vector in `dir` by the hash of its text, so the same text gives the same vector on every run and a
 * scripted eval re-derives exactly. A file is written whole and then renamed, so a crash leaves no half file.
 */
export function cachedEmbedder(inner: Embedder, dir: string): Embedder {
  mkdirSync(dir, { recursive: true });
  const path = (text: string) => join(dir, `${contentHash(inner.model, text)}.f32`);
  return {
    model: inner.model,
    get loading() {
      return inner.loading;
    },
    // The cache answers what it holds at once, and it is for evals, which load the model first. So it counts as loaded, and a recall
    // that misses it waits for the model. Were it to pass on the model's state, a query it held would never load the model.
    floor: inner.floor,
    warm: () => inner.warm?.(),
    async embed(texts) {
      const out = new Array<Float32Array | undefined>(texts.length);
      const missing: number[] = [];
      texts.forEach((t, i) => {
        try {
          const b = readFileSync(path(t));
          if (b.length !== DIMS * 4) throw new Error("not a whole vector");
          out[i] = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
        } catch {
          missing.push(i);
        }
      });
      if (missing.length) {
        const made = await inner.embed(missing.map((i) => texts[i]!));
        missing.forEach((i, k) => {
          out[i] = made[k]!;
          const tmp = `${path(texts[i]!)}.${process.pid}.tmp`;
          writeFileSync(tmp, Buffer.from(made[k]!.buffer, made[k]!.byteOffset, DIMS * 4));
          renameSync(tmp, path(texts[i]!));
        });
      }
      return out as Float32Array[];
    },
  };
}

/** The embedder the settings name, or null when they name none. */
export function embedderFor(c: Config["embedding"]): Embedder | null {
  if (c.provider === "off") return null;
  const embedder = c.provider === "fake" ? fakeEmbedder() : localEmbedder(c);
  return c.cacheDir ? cachedEmbedder(embedder, c.cacheDir) : embedder;
}
