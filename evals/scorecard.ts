import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** One benchmark run: what was measured, on which code, with which settings. */
export type Scorecard = {
  suite: string;
  commit: string;
  settings: Record<string, unknown>;
  metrics: Record<string, unknown>;
};

const here = dirname(fileURLToPath(import.meta.url));

function commit() {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();
    return git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--", "../src") ? "+changes" : "");
  } catch {
    return "unknown";
  }
}

/** Prints a scorecard and saves it under evals/results/. */
export function report(suite: string, settings: Scorecard["settings"], metrics: Scorecard["metrics"]): Scorecard {
  const card: Scorecard = { suite, commit: commit(), settings, metrics };
  const file = join(here, "results", `${suite}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(card, null, 2) + "\n");
  console.log(JSON.stringify(card, null, 2));
  console.log(`\nSaved to ${file}`);
  return card;
}

/** Reads `--name value` flags. */
export function flags(argv = process.argv.slice(2)) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) out[a.slice(2)] = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
  }
  return out;
}
