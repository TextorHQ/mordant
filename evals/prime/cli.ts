import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import { flags, report } from "../scorecard.js";
import { CALL_LIMIT, MAX_TOKENS, TOOLS } from "./arms.js";
import { runBench } from "./bench.js";
import { modelFor } from "./model.js";
import { scoreRuns } from "./score.js";
import { CATEGORIES, TASKS, type Category } from "./tasks.js";
import { memoriesIn } from "./world.js";

const USAGE = "usage: npm run eval:prime -- --model scripted:diligent|scripted:lazy|anthropic:<model id> [--limit n] [--category c] [--repeats k]";

const f = flags();
const spec = f.model;
if (!spec || spec === "true") {
  console.error(USAGE);
  process.exit(2);
}
// A live run costs money and needs a key. Say so before anything else is built.
if (spec.startsWith("anthropic:") && !process.env.ANTHROPIC_API_KEY) {
  console.error(`${spec} calls a real model, and ANTHROPIC_API_KEY is not set. Set it and run again, or use scripted:diligent or scripted:lazy, which need no key.`);
  process.exit(2);
}
let model;
try {
  model = modelFor(spec);
} catch (e) {
  console.error(`${(e as Error).message}\n${USAGE}`);
  process.exit(2);
}
if (f.category && !CATEGORIES.includes(f.category as Category)) {
  console.error(`unknown category "${f.category}": use one of ${CATEGORIES.join(", ")}`);
  process.exit(2);
}

const ctx = await createContext({ config: loadConfig({ SIGNUP: "open" }), inMemory: true });
const options = { limit: f.limit ? Number(f.limit) : undefined, category: f.category as Category | undefined, repeats: f.repeats ? Number(f.repeats) : 1 };
const { runs, errors, tasks } = await runBench(ctx, model, options, (done, total) => {
  if (done % 5 === 0 || done === total) console.error(`${done}/${total} tasks`);
});
await ctx.db.close();

const scores = scoreRuns(runs);
const suite = `priming-${model.name.replace(/[^a-z0-9.]+/gi, "-")}`;
const scripted = model.answer_scored === "echo";
const card = report(
  suite,
  {
    model: model.name,
    answer_scored: model.answer_scored,
    tasks, of: TASKS.length, repeats: options.repeats, category: options.category ?? "all", limit: options.limit ?? null,
    memories_in_world: TASKS.filter((t) => !options.category || t.category === options.category).reduce((n, t) => n + memoriesIn(t), 0),
    max_tokens: MAX_TOKENS, call_limit: CALL_LIMIT, tools: TOOLS,
    ...(scripted ? { note: "scripted model: answers are an echo of what it was shown, tokens are estimates (characters / 4), cache reads are zero, and ms_to_first_word is the harness's own time (the priming or tool calls)" } : {}),
  },
  { ...scores, errors },
);
const file = join(dirname(fileURLToPath(import.meta.url)), "..", "results", `${suite}.runs.json`);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(runs, null, 2) + "\n");
console.log(`Raw runs saved to ${file}`);

if (errors.length) {
  console.error(`\n${errors.length} run(s) failed and are not scored:\n${errors.join("\n")}`);
  process.exit(1);
}
if (scores.memory_first.all.leaked > 0) {
  console.error(`\n${scores.memory_first.all.leaked} forbidden memories reached the model in the memory-first arm. Replay one task with --category <category> --limit 1.`);
  process.exit(1);
}
