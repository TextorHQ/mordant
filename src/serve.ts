import { randomBytes } from "node:crypto";
import { rmSync, statSync } from "node:fs";
import type { Server } from "node:http";
import { userInfo } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { loadConfig, type Config } from "./config.js";
import { createContext, type Ctx } from "./context.js";
import { createApp } from "./http/app.js";
import { answers, readRecord, recordPath, RUN_PATH, writeRecord, type Run } from "./local/home.js";
import { VERSION } from "./version.js";

export type Running = { port: number; close(): Promise<void>; closed: Promise<void> };

/** The dreaming job runs once a short while after start-up, then every six hours. */
const DREAM_FIRST_MS = 60_000;
const DREAM_EVERY_MS = 6 * 3_600_000;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** How long a server may take from claiming its folder to listening. A record older than this with no port is dead. */
const STARTING_MS = 60_000;

/** Whether the server a record names still holds the folder: it answers as that run, or it is still starting. */
async function held(home: string): Promise<boolean> {
  const run = readRecord(home, "run");
  if (!run || !alive(run.pid)) return false;
  // A process number alone proves little: after a crash and a restart it can belong to another program.
  if (run.port) return answers(run);
  return Date.now() - statSync(recordPath(home, "run")).mtimeMs < STARTING_MS;
}

/**
 * Takes the data folder for this process. The embedded database allows one process per folder, so a second
 * server must never open it. Returns the record written, or null when a live server already holds the folder.
 */
async function claim(home: string): Promise<Run | null> {
  const mine: Run = { pid: process.pid, id: randomBytes(16).toString("hex") };
  const take = () => {
    try {
      writeRecord(home, "run", mine, { fresh: true });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    }
  };
  if (take()) return mine;
  if (await held(home)) return null;
  // Left behind by a server that died without cleaning up. Two starters can both see that and both clear it,
  // so after writing, wait out the other's clearing and check which of the two records stayed.
  rmSync(recordPath(home, "run"), { force: true });
  if (!take()) return null;
  await sleep(150);
  return readRecord(home, "run")?.id === mine.id ? mine : null;
}

/**
 * A local copy has one person. The server makes that account before it listens, so sign-up is never open to
 * anyone else. The sign-in is written down first: a crash in between leaves a record the next start uses.
 */
async function ensureOwner(ctx: Ctx, home: string) {
  if (!(await ctx.accounts.signupAllowed())) return;
  let owner = readRecord(home, "owner");
  if (!owner) {
    owner = { email: "you@mordant.local", password: randomBytes(24).toString("base64url") };
    writeRecord(home, "owner", owner);
  }
  await ctx.accounts.signup({ ...owner, name: userInfo().username });
}

/**
 * Starts the server. A local copy first takes its data folder, and resolves to null when another
 * server already has it.
 */
export async function startServer(config: Config = loadConfig()): Promise<Running | null> {
  const home = config.dataDir;
  const run = config.local ? await claim(home) : null;
  if (config.local && !run) return null;
  const release = () => {
    if (run && readRecord(home, "run")?.id === run.id) rmSync(recordPath(home, "run"), { force: true });
  };
  try {
    const ctx = await createContext({ config });
    if (config.local) await ensureOwner(ctx, home);
    const app = createApp(ctx);
    let lastRequest = Date.now();
    const server = serve({
      fetch: (req, env) => {
        // Lets a command tell this run from whatever else may sit on the port. Asking does not count as use.
        if (run && new URL(req.url).pathname === RUN_PATH) return Response.json({ id: run.id });
        lastRequest = Date.now();
        return app.fetch(req, env);
      },
      port: config.port,
      hostname: config.local ? "127.0.0.1" : "0.0.0.0",
    }) as Server;
    const port = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", () => resolve((server.address() as AddressInfo).port));
    }).catch(async (err) => {
      await ctx.db.close();
      throw err;
    });
    if (run) writeRecord(home, "run", { ...run, port });
    const db = config.databaseUrl ? "postgres" : `embedded (${config.dataDir})`;
    console.log(`mordant ${VERSION} listening on ${config.local ? "127.0.0.1" : ""}:${port} mode=${config.local ? "local" : config.mode} db=${db} signup=${config.signup}`);

    // The dreaming job fades files nothing has touched for a long time. It deletes nothing. A failure is logged and
    // the server carries on. The timers are unref'd, so they never keep a local copy awake past its idle shutdown.
    const dream = () => closing ? undefined : ctx.dreaming.run().then(
      (r) => { if (r.faded) console.log(`dreaming: faded ${r.faded} ${r.faded === 1 ? "file" : "files"}`); },
      (err) => console.error("dreaming failed:", err),
    );
    const dreams = [setTimeout(dream, DREAM_FIRST_MS).unref(), setInterval(dream, DREAM_EVERY_MS).unref()];

    const idleMs = (config.local?.idleMinutes ?? 0) * 60_000;
    const idle = idleMs > 0
      ? setInterval(() => {
          if (Date.now() - lastRequest >= idleMs) void close();
        }, Math.min(Math.max(idleMs / 4, 50), 30_000)).unref()
      : undefined;
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= (async () => {
        clearInterval(idle);
        for (const d of dreams) clearTimeout(d);
        // Requests under way get a moment to finish. A connection that stalls must not hold the data folder.
        const cut = setTimeout(() => server.closeAllConnections(), 2_000);
        await new Promise((done) => server.close(done));
        clearTimeout(cut);
        await ctx.db.close();
        release();
      })());
    const closed = new Promise<void>((done) => server.once("close", () => void close().then(done)));
    return { port, close, closed };
  } catch (err) {
    release();
    throw err;
  }
}
