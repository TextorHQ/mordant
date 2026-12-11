#!/usr/bin/env node
// SEED ONLY, not a user path. Makes a writable project mind in a sandbox's memory, as its owner, so that
// `mordant project publish <mind>` has something to publish. The local core has no CLI command or MCP tool that
// makes one (see features/project-memory-files.md, Gotchas). Never use this as the proof of a feature.
//
//   seed-mind.mjs <RUN> <mind-name> [repo-url] [--memory <name>]
//
// The memory must exist and its daemon must be running (any earlier m.sh command that needed it will do).
// Prints the mind as JSON.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const at = args.indexOf("--memory");
const memory = at >= 0 ? args.splice(at, 2)[1] : "default";
const [run, name, repoUrl] = args;
if (!run || !name) {
  console.error("usage: seed-mind.mjs <RUN> <mind-name> [repo-url] [--memory <name>]");
  process.exit(2);
}
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const home = join(run, "m", memory);
const { port } = read(join(home, "run.json"));
const { session } = read(join(home, "cli.json"));
const res = await fetch(`http://127.0.0.1:${port}/v1/shared-minds`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${session}` },
  body: JSON.stringify({ kind: "project", name, ...(repoUrl ? { repo_url: repoUrl } : {}) }),
});
const body = await res.text();
console.log(body);
const evidence = readFileSync(join(run, "sandbox.env"), "utf8").match(/^EVIDENCE=(.*)$/m)[1];
appendFileSync(join(evidence, "transcript.txt"), `\n### SEED (owner API, not a user path) POST /v1/shared-minds ${name} ${repoUrl ?? ""}\n${body}\n--- status ${res.status}\n`);
process.exit(res.ok ? 0 : 1);
