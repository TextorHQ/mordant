#!/usr/bin/env node
// The person's review view over REST, with the owner's session. The CLI has no review command yet, so this is how a
// run reads what a person sees: every memory they may see, in any state, and one memory's story.
//
//   review.mjs <RUN> [path-and-query] [--memory <name>]
//
// The path defaults to /v1/review. Try /v1/review/summary, /v1/review?statuses=proposed or /v1/review/<id>.
// The daemon must be running (any earlier m.sh command that needed it will do). Prints the reply as JSON.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const at = args.indexOf("--memory");
const memory = at >= 0 ? args.splice(at, 2)[1] : "default";
const [run, path = "/v1/review"] = args;
if (!run) {
  console.error("usage: review.mjs <RUN> [path-and-query] [--memory <name>]");
  process.exit(2);
}
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const home = join(run, "m", memory);
const { port } = read(join(home, "run.json"));
const { session } = read(join(home, "cli.json"));
const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${session}` } });
const body = await res.text();
console.log(body);
const evidence = readFileSync(join(run, "sandbox.env"), "utf8").match(/^EVIDENCE=(.*)$/m)[1];
appendFileSync(join(evidence, "transcript.txt"), `\n### REVIEW (owner session) GET ${path}\n${body}\n--- status ${res.status}\n`);
process.exit(res.ok ? 0 : 1);
