import { flags, report } from "../scorecard.js";
import { load, runQuestion, sample, scorable, summarize, type Row } from "./bench.js";

const f = flags();
if (!f.data) {
  console.error("usage: npm run eval:longmemeval -- --data <longmemeval_s.json> [--limit <questions>]\nSee evals/README.md for where to get the file.");
  process.exit(2);
}
const all = load(f.data).filter(scorable);
const questions = sample(all, Number(f.limit ?? all.length));
const rows: Row[] = [];
for (const [i, q] of questions.entries()) {
  rows.push(...(await runQuestion(q)));
  if ((i + 1) % 10 === 0) console.error(`${i + 1}/${questions.length}`);
}
report("longmemeval", { data: f.data.split("/").pop(), questions: questions.length, of: all.length, granularity: "turn" }, summarize(rows));
