import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname } from "node:path";
import { flags } from "../scorecard.js";
import { CHARTS_DIR, writeCharts } from "./charts.js";
import { FULL, makePart, makeResults, RESULTS_FILE, type Options, type Part, type Results } from "./results.js";

const USAGE = "usage: npm run eval:memory-file [-- --charts-only] [-- --sizes 10,100 --repeats 2 --leak-seeds 5 --jobs N]\n  --jobs: processes side by side, one for the tasks, one for the growth, and the rest for runs of the leak seeds.";
const f = flags();
if (f.help) {
  console.error(USAGE);
  process.exit(2);
}

let results: Results;
if (f["charts-only"]) {
  results = JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as Results;
} else {
  const o: Options = {
    sizes: f.sizes ? f.sizes.split(",").map(Number) : FULL.sizes,
    repeats: f.repeats ? Number(f.repeats) : FULL.repeats,
    leakSeeds: f["leak-seeds"] ? Number(f["leak-seeds"]) : FULL.leakSeeds,
  };
  if ([...o.sizes, o.repeats, o.leakSeeds].some((x) => !Number.isInteger(x) || x < 1)) {
    console.error(USAGE);
    process.exit(2);
  }
  const t0 = performance.now();
  const progress = (msg: string) => console.error(`${msg} (${Math.round((performance.now() - t0) / 1000)} s)`);
  if (f.part) {
    // One part, for a parent run: print it on one line.
    const [section, first, last] = f.part.split(/[:-]/);
    const part = (section === "leak" ? { section, first: Number(first), last: Number(last) } : { section }) as Part;
    console.log(`PART ${JSON.stringify(await makePart(part, o, progress))}`);
    process.exit(0);
  }
  const jobs = f.jobs ? Number(f.jobs) : Math.max(1, Math.min(4, availableParallelism() - 2));
  results = await makeResults(o, progress, jobs);
  mkdirSync(dirname(RESULTS_FILE), { recursive: true });
  writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2) + "\n");
  console.log(`Saved to ${RESULTS_FILE}`);
}
for (const file of writeCharts(results)) console.log(`Wrote ${file}`);
console.log(`Charts are in ${CHARTS_DIR}`);
if (results.growth.some((g) => g.priming.leaked > 0) || results.leak.priming.forbidden > 0) {
  console.error("\nA priming held a memory its readers may not see. Run the leak benchmark.");
  process.exit(1);
}
