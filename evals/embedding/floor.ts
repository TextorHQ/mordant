/**
 * How close two unrelated texts come under a model, so recall by meaning can ignore a memory no closer than that.
 * Pairs of sentences are drawn from different files of docs/, which are about different things, and the cosine of
 * each pair is measured. It prints the percentiles. A floor at the top of this distribution passes only what is
 * closer than unrelated text gets, and it is set without looking at any eval's memories or probes.
 *   npx tsx evals/embedding/floor.ts [--embedder fake|local] [--pairs 4000] [--models-dir <dir>]
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadConfig } from "../../src/config.js";
import { embedderFor } from "../../src/encode/embedder.js";

const { values } = parseArgs({ options: { embedder: { type: "string", default: "fake" }, pairs: { type: "string", default: "4000" }, "models-dir": { type: "string" } } });
const docs = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs");
const files = readdirSync(docs).filter((f) => f.endsWith(".md")).map((f) => readFileSync(join(docs, f), "utf8")
  .replace(/`[^`]*`|\([^)]*\)|[#*|>_\[\]]/g, " ").split(/(?<=[.?!])\s+/).map((s) => s.replace(/\s+/g, " ").trim())
  .filter((s) => s.length >= 30 && s.length <= 200 && /^[A-Z]/.test(s)));
const usable = files.filter((f) => f.length >= 20);
let seed = 11;
const rand = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * n);
const pairs: [string, string][] = [];
while (pairs.length < Number(values.pairs)) {
  const a = rand(usable.length), b = rand(usable.length);
  if (a === b) continue;
  pairs.push([usable[a]![rand(usable[a]!.length)]!, usable[b]![rand(usable[b]!.length)]!]);
}
const embedder = embedderFor(loadConfig({ MORDANT_EMBEDDER: values.embedder!, ...(values["models-dir"] ? { MORDANT_MODELS_DIR: values["models-dir"] } : {}) }).embedding)!;
const cos: number[] = [];
for (let i = 0; i < pairs.length; i += 32) {
  const batch = pairs.slice(i, i + 32);
  const v = await embedder.embed(batch.flat());
  for (let k = 0; k < batch.length; k++) {
    const x = v[2 * k]!, y = v[2 * k + 1]!;
    let d = 0;
    for (let j = 0; j < x.length; j++) d += x[j]! * y[j]!;
    cos.push(d);
  }
}
cos.sort((a, b) => a - b);
const at = (p: number) => cos[Math.min(cos.length - 1, Math.floor(cos.length * p))]!.toFixed(3);
console.log(`${embedder.model}: ${cos.length} unrelated pairs from ${usable.length} files. cosine p50 ${at(0.5)}  p90 ${at(0.9)}  p99 ${at(0.99)}  p99.9 ${at(0.999)}  max ${at(1)}`);
