import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modelFor } from "../prime/model.js";
import { flags, report } from "../scorecard.js";
import {
  CONTEXT_ARMS, load, runQuestion, sample, scorable, summarize, summarizeContext, WINDOW, type Answerer, type ContextRow, type Hypothesis, type Row,
} from "./bench.js";

const USAGE = "usage: npm run eval:longmemeval -- --data <longmemeval_s.json> [--limit <questions>] [--window <tokens>] [--model anthropic:<model id>]\nSee evals/README.md for where to get the file.";
const f = flags();
if (!f.data) {
  console.error(USAGE);
  process.exit(2);
}
// Answering costs money and needs a key. Say so before anything is built.
if (f.model && f.model.startsWith("anthropic:") && !process.env.ANTHROPIC_API_KEY) {
  console.error(`${f.model} calls a real model, and ANTHROPIC_API_KEY is not set. Leave out --model to score retrieval and context only, which needs no key.`);
  process.exit(2);
}
const model = f.model ? modelFor(f.model) : null;
const window = Number(f.window ?? WINDOW);

/** The same instruction for both arms. Only the memory differs. */
const INSTRUCTION = "You are a chat assistant with a memory of your past conversations with this user. Answer the user's question from that memory, briefly. If the memory does not hold the answer, say you do not know.";
const answer: Answerer | undefined = model
  ? async (_arm, context, q) => {
      const turn = await model.turn({
        system: [{ text: `${INSTRUCTION}\n\n${context}`, cache: true }],
        messages: [{ role: "user", content: q.question_date ? `(Today is ${q.question_date}.) ${q.question}` : q.question }],
        tools: [], max_tokens: 1024,
      });
      return turn.text;
    }
  : undefined;

const all = load(f.data).filter(scorable);
const questions = sample(all, Number(f.limit ?? all.length));
const rows: Row[] = [];
const context: ContextRow[] = [];
const hypotheses: Hypothesis[] = [];
for (const [i, q] of questions.entries()) {
  const r = await runQuestion(q, { window, answer });
  rows.push(...r.rows);
  context.push(...r.context);
  hypotheses.push(...r.hypotheses);
  if ((i + 1) % 10 === 0) console.error(`${i + 1}/${questions.length}`);
}
report(
  "longmemeval",
  { data: f.data.split("/").pop(), questions: questions.length, of: all.length, granularity: "turn", window, model: model?.name ?? null },
  { ...summarize(rows), context: summarizeContext(context) },
);
if (model) {
  // One file per arm, in the form the dataset's own scorer reads: {"question_id", "hypothesis"} per line.
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "results");
  mkdirSync(dir, { recursive: true });
  for (const arm of CONTEXT_ARMS) {
    const file = join(dir, `longmemeval-${arm}.hypotheses.jsonl`);
    writeFileSync(file, hypotheses.filter((h) => h.arm === arm).map(({ question_id, hypothesis }) => JSON.stringify({ question_id, hypothesis })).join("\n") + "\n");
    console.log(`Answers saved to ${file}`);
  }
}
