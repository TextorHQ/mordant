import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";

/** The port the first memory listens on. Each further memory takes the next one. */
export const LOCAL_PORT = 4673;

/**
 * Where Mordant keeps things on this machine, by the XDG Base Directory rules: settings, data, and state
 * (logs). MORDANT_HOME puts all three in one folder, for a throwaway copy or a test.
 */
export type Roots = { config: string; data: string; state: string };

export function roots(env: NodeJS.ProcessEnv = process.env): Roots {
  if (env.MORDANT_HOME) return { config: env.MORDANT_HOME, data: env.MORDANT_HOME, state: env.MORDANT_HOME };
  const home = homedir();
  // XDG says a relative path in one of these is not valid and must be ignored.
  const xdg = (name: string, fallback: string) => join(env[name] && isAbsolute(env[name]) ? env[name] : fallback, "mordant");
  if (platform() === "win32") {
    const local = env.LOCALAPPDATA ?? join(home, "AppData", "Local");
    return { config: xdg("XDG_CONFIG_HOME", env.APPDATA ?? join(home, "AppData", "Roaming")), data: xdg("XDG_DATA_HOME", local), state: xdg("XDG_STATE_HOME", local) };
  }
  return {
    config: xdg("XDG_CONFIG_HOME", join(home, ".config")),
    data: xdg("XDG_DATA_HOME", join(home, ".local", "share")),
    state: xdg("XDG_STATE_HOME", join(home, ".local", "state")),
  };
}

/** The variables that decide where a memory is. An agent app must be handed the ones set here, or it would look somewhere else. */
export const PLACE_VARS = ["MORDANT_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"] as const;

const MemoryName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "a memory's name is lower-case letters, digits and dashes, 32 at most");

/** The settings file: which memories there are, each one's port, and which one a command means when it names none. */
const Settings = z.object({
  default: MemoryName.default("default"),
  memories: z.record(MemoryName, z.object({ port: z.number().int() })).default({}),
});
type Settings = z.infer<typeof Settings>;

const settingsPath = (r: Roots) => join(r.config, "config.json");

function readSettings(r: Roots): Settings {
  try {
    return Settings.parse(JSON.parse(readFileSync(settingsPath(r), "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return Settings.parse({});
    throw new Error(`${settingsPath(r)} could not be read: ${err instanceof Error ? err.message : err}`);
  }
}

function writeSettings(r: Roots, value: Settings) {
  mkdirSync(r.config, { recursive: true, mode: 0o700 });
  const tmp = `${settingsPath(r)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(Settings.parse(value), null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, settingsPath(r));
}

/**
 * One memory on this machine: its own data, its own server and its own owner. `home` holds the database, the
 * files and the records below. The record of the running server is kept there too, beside the data it guards,
 * so every program finds it whatever its environment.
 */
export type Memory = { name: string; home: string; log: string; port: number };

const at = (r: Roots, name: string, port: number): Memory => ({ name, home: join(r.data, name), log: join(r.state, `${name}.log`), port });

/** Every memory on this machine, and the name of the one used by default. */
export function memories(env: NodeJS.ProcessEnv = process.env): { default: string; all: Memory[] } {
  const r = roots(env);
  const s = readSettings(r);
  return { default: s.default, all: Object.entries(s.memories).map(([name, m]) => at(r, name, m.port)) };
}

/** Makes a memory. It gets the next free port after the ones already given out. */
export function addMemory(name: string, env: NodeJS.ProcessEnv = process.env): Memory {
  const r = roots(env);
  const s = readSettings(r);
  MemoryName.parse(name);
  if (s.memories[name]) throw new Error(`There is already a memory named ${name}.`);
  const port = Math.max(LOCAL_PORT - 1, ...Object.values(s.memories).map((m) => m.port)) + 1;
  writeSettings(r, { ...s, memories: { ...s.memories, [name]: { port } } });
  return at(r, name, port);
}

/** Makes a memory the one a command means when it names none. */
export function useMemory(name: string, env: NodeJS.ProcessEnv = process.env) {
  const r = roots(env);
  const s = readSettings(r);
  if (!s.memories[name]) throw new Error(`There is no memory named ${name}. Make it with \`mordant new ${name}\`.`);
  writeSettings(r, { ...s, default: name });
}

/**
 * The memory a command works on: the one named, or MORDANT_MEMORY, or the default. The default one is made
 * on first use. Any other must be made with `mordant new`, so a mistyped name never starts an empty memory.
 */
export function memory(name: string | undefined, env: NodeJS.ProcessEnv = process.env, opts: { create?: boolean } = { create: true }): Memory {
  const r = roots(env);
  const s = readSettings(r);
  const wanted = name ?? env.MORDANT_MEMORY ?? s.default;
  const found = s.memories[wanted];
  if (found) return at(r, wanted, found.port);
  if (wanted === s.default && opts.create) return addMemory(wanted, env);
  throw new Error(`There is no memory named ${wanted}. Make it with \`mordant new ${wanted}\`.`);
}

/**
 * Who owns this copy. The server writes it when it makes the account. The secret proves to the server that a caller
 * is the owner's own command, and the server trades it for a session at POST /v1/auth/bootstrap.
 */
export const Owner = z.object({ secret: z.string().min(32) });
export type Owner = z.infer<typeof Owner>;

/**
 * The running server. A record with no port is a server that has not started listening yet. `id` is a secret of
 * that one run: a server that answers with it is the one the record names, whatever its process number says.
 * `version` is the Mordant that server runs. A record without one was written by a version that did not keep it.
 */
export const Run = z.object({ pid: z.number().int(), id: z.string(), version: z.string().optional(), port: z.number().int().optional() });
export type Run = z.infer<typeof Run>;

/** What the command line keeps between runs: its sign-in, and the token of each agent it connected. */
export const Cli = z.object({
  session: z.string().optional(),
  agents: z.record(z.string(), z.object({ agentId: z.string(), grantId: z.string(), token: z.string() })).default({}),
});
export type Cli = z.infer<typeof Cli>;

/** How much of each outside session has been brought in, by where it came from, so a second run adds only what is new. */
export const Ingested = z.record(z.string(), z.record(z.string(), z.number().int()));
export type Ingested = z.infer<typeof Ingested>;

const RECORDS = { owner: Owner, run: Run, cli: Cli, ingested: Ingested } as const;
type Records = { owner: Owner; run: Run; cli: Cli; ingested: Ingested };

export const recordPath = (home: string, name: keyof Records) => join(home, `${name}.json`);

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
