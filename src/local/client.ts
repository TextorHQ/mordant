import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { Config } from "../config.js";
import { loadConfig } from "../config.js";
import { dirname } from "node:path";
import { VERSION } from "../version.js";
import { answers, readRecord, writeRecord, type Cli, type Memory } from "./home.js";

/** The settings of a memory's server: embedded database in its home, this machine only. */
export function localConfig(m: Memory, env: NodeJS.ProcessEnv = process.env): Config {
  return loadConfig({
    MORDANT_LOCAL: "1",
    DATA_DIR: m.home,
    PORT: env.MORDANT_PORT ?? String(m.port),
    MORDANT_IDLE_MINUTES: env.MORDANT_IDLE_MINUTES,
    MORDANT_CONSOLIDATOR_MODEL: env.MORDANT_CONSOLIDATOR_MODEL,
    MORDANT_MEDIA_MAX_MB: env.MORDANT_MEDIA_MAX_MB,
    // A test passes its own env and still gets the embedder its runner chose, so it never downloads the model.
    MORDANT_EMBEDDER: env.MORDANT_EMBEDDER ?? process.env.MORDANT_EMBEDDER,
    MORDANT_EMBEDDING_MODEL: env.MORDANT_EMBEDDING_MODEL,
    MORDANT_EMBEDDING_REVISION: env.MORDANT_EMBEDDING_REVISION,
    MORDANT_MODELS_DIR: env.MORDANT_MODELS_DIR,
    MORDANT_EMBEDDING_CACHE_DIR: env.MORDANT_EMBEDDING_CACHE_DIR,
    MORDANT_BOOTSTRAP_SECRET: env.MORDANT_BOOTSTRAP_SECRET,
  });
}

/** The address of the running local server, or null when none answers as the run on record. */
export async function running(home: string): Promise<string | null> {
  const run = readRecord(home, "run");
  return run && (await answers(run)) ? `http://127.0.0.1:${run.port}` : null;
}

const logTail = (m: Memory) => {
  try {
    return readFileSync(m.log, "utf8").trim().split("\n").slice(-5).join("\n");
  } catch {
    return "";
  }
};

/**
 * Starts the local server in the background unless it is already running, and returns its address.
 * A server of another version is stopped first, so a command never talks to a daemon the upgrade left behind.
 * Safe to call from several programs at once: the server itself lets only one of them hold the data.
 * `launch` is the program and flags that start a server, ahead of `serve`: this command's own by default.
 */
export async function ensureRunning(m: Memory, opts: { keep?: boolean; launch?: string[] } = {}): Promise<string> {
  const { home } = m;
  const run = readRecord(home, "run");
  if (run && (await answers(run))) {
    if (run.version === VERSION) return `http://127.0.0.1:${run.port}`;
    await stop(home);
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(m.log), { recursive: true, mode: 0o700 });
  const log = openSync(m.log, "a", 0o600);
  // The same Node and the same flags that run this command, so it works from source as well as when installed.
  const [command, ...args] = opts.launch ?? [process.execPath, ...process.execArgv, process.argv[1]!];
  const child = spawn(command!, [...args, "serve", "--memory", m.name], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", log, log],
    env: { ...process.env, ...(opts.keep ? { MORDANT_IDLE_MINUTES: "0" } : {}) },
  });
  closeSync(log);
  let failed: number | null = null;
  child.once("exit", (code) => (failed = code ?? 1));
  child.unref();
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    const url = await running(home);
    if (url) return url;
    // A clean exit means another program's server took the folder first. Keep waiting for that one.
    if (failed) break;
    await sleep(100);
  }
  throw new Error(`Mordant did not start. The end of ${m.log}:\n${logTail(m)}`);
}

/** Stops the local server. Returns false when none was running. */
export async function stop(home: string): Promise<boolean> {
  let run = readRecord(home, "run");
  // A server that is still starting has no port yet. Give it a moment to be one we can recognise.
  for (const deadline = Date.now() + 10_000; run && !run.port && Date.now() < deadline; run = readRecord(home, "run")) await sleep(100);
  // Only a server that answers as this run is signalled. The process number alone may be another program's by now.
  if (!run || !(await answers(run))) return false;
  process.kill(run.pid, "SIGTERM");
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; await sleep(50)) {
    if (readRecord(home, "run")?.id !== run.id) return true;
  }
  throw new Error(`Mordant (process ${run.pid}) did not stop.`);
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(url: string, token: string | null, path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const res = await fetch(url + path, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) throw new ApiError(res.status, data.message ?? data.error ?? res.statusText);
  return data as T;
}

/** The owner of this copy, signed in. Every command that manages the account works through this. */
export type OwnerApi = {
  url: string;
  privateChannelId: string;
  get<T>(path: string): Promise<T>;
  send<T>(path: string, body: unknown, method?: string): Promise<T>;
};

const cli = (home: string): Cli => readRecord(home, "cli") ?? { agents: {} };

/** Signs in as the owner, starting the server if needed. The session is kept, so most commands never sign in again. */
export async function ownerApi(m: Memory): Promise<OwnerApi> {
  const { home } = m;
  const url = await ensureRunning(m);
  let session = cli(home).session;
  const works = session && (await call(url, session, "/v1/me").then(() => true, (err) => { if (err instanceof ApiError && err.status === 401) return false; throw err; }));
  if (!works) {
    // Only a missing session needs the owner's secret, so a copy whose owner record is old still works while it has one.
    const owner = readRecord(home, "owner");
    if (!owner) throw new Error(`${home} holds a Mordant that the mordant command did not set up, so it has no sign-in for it.`);
    session = (await call<{ token: string }>(url, null, "/v1/auth/bootstrap", { secret: owner.secret })).token;
    writeRecord(home, "cli", { ...cli(home), session });
  }
  const token = session!;
  // The account's first channel is the owner's private one, made with the account.
  const mine = (await call<{ id: string; kind: string }[]>(url, token, "/v1/channels")).find((c) => c.kind === "owner_only");
  if (!mine) throw new Error("This Mordant has no private channel for its owner.");
  return {
    url,
    privateChannelId: mine.id,
    get: (path) => call(url, token, path),
    send: (path, body, method) => call(url, token, path, body, method),
  };
}

type Principal = { id: string; kind: string; display_name: string };

/** The person or agent of that name in the account, made if it is not there yet. */
export async function ensurePrincipal(api: OwnerApi, kind: "person" | "agent", name: string): Promise<string> {
  const found = (await api.get<Principal[]>("/v1/principals")).find((p) => p.kind === kind && p.display_name === name);
  return found?.id ?? (await api.send<{ id: string }>("/v1/principals", { kind, display_name: name })).id;
}

/**
 * The token of the agent connected under this name. Makes the agent and issues its grant the first time,
 * and again only if the server says the grant it held is no longer good. The grant covers the owner's private channel by default.
 */
export async function ensureAgent(m: Memory, name: string): Promise<string> {
  const { home } = m;
  const api = await ownerApi(m);
  const held = cli(home).agents[name];
  const good = held && (await call(api.url, held.token, "/v1/channels").then(() => true, (err) => { if (err instanceof ApiError && err.status === 401) return false; throw err; }));
  if (good) return held.token;
  const agentId = await ensurePrincipal(api, "agent", name);
  const grant = await api.send<{ id: string; token: string }>("/v1/grants", { agent_id: agentId, default_channel_id: api.privateChannelId });
  const state = cli(home);
  writeRecord(home, "cli", { ...state, agents: { ...state.agents, [name]: { agentId, grantId: grant.id, token: grant.token } } });
  return grant.token;
}

/** The token `connect` stored for this agent, or null. Reading it never issues a grant. */
export const agentToken = (home: string, name: string) => cli(home).agents[name]?.token ?? null;
