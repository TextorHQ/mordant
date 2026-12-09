import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/** The port a local Mordant listens on unless MORDANT_PORT names another. */
export const LOCAL_PORT = 4673;

/** The folder a local Mordant keeps everything in: the database, files, and the records below. */
export const homeDir = (env: NodeJS.ProcessEnv = process.env) => env.MORDANT_HOME || join(homedir(), ".mordant");

/** Who owns this copy. Written once, by the server, when it makes the account. */
export const Owner = z.object({ email: z.string(), password: z.string() });
export type Owner = z.infer<typeof Owner>;

/**
 * The running server. A record with no port is a server that has not started listening yet. `id` is a secret of
 * that one run: a server that answers with it is the one the record names, whatever its process number says.
 */
export const Run = z.object({ pid: z.number().int(), id: z.string(), port: z.number().int().optional() });
export type Run = z.infer<typeof Run>;

/** What the command line keeps between runs: its sign-in, and the token of each agent it connected. */
export const Cli = z.object({
  session: z.string().optional(),
  agents: z.record(z.string(), z.object({ agentId: z.string(), grantId: z.string(), token: z.string() })).default({}),
});
export type Cli = z.infer<typeof Cli>;

const RECORDS = { owner: Owner, run: Run, cli: Cli } as const;
type Records = { owner: Owner; run: Run; cli: Cli };

export const recordPath = (home: string, name: keyof Records | "log") => join(home, name === "log" ? "mordant.log" : `${name}.json`);

/** Reads a record. A missing or half-written one reads as absent. */
export function readRecord<K extends keyof Records>(home: string, name: K): Records[K] | null {
  try {
    return RECORDS[name].parse(JSON.parse(readFileSync(recordPath(home, name), "utf8"))) as Records[K];
  } catch {
    return null;
  }
}

/**
 * Writes a record whole, readable by this user only. It is written beside its place and moved in, so a reader
 * never sees half of one. `fresh` fails with EEXIST if the record is already there.
 */
export function writeRecord<K extends keyof Records>(home: string, name: K, value: Records[K], opts: { fresh?: boolean } = {}) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = recordPath(home, name);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(RECORDS[name].parse(value), null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  if (!opts.fresh) return renameSync(tmp, path);
  try {
    linkSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Whether the server a record names is the one answering on its port. */
export async function answers(run: Run): Promise<boolean> {
  if (!run.port) return false;
  try {
    const res = await fetch(`http://127.0.0.1:${run.port}${RUN_PATH}`, { signal: AbortSignal.timeout(2_000) });
    return res.ok && ((await res.json()) as { id?: string }).id === run.id;
  } catch {
    return false;
  }
}

/** Where a local server says which run it is. */
export const RUN_PATH = "/local/run";
