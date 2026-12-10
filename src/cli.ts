#!/usr/bin/env node
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { platform } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createContext } from "./context.js";
import { agentToken, ensureAgent, ensureRunning, localConfig, ownerApi, running, stop } from "./local/client.js";
import { CLIENTS, connectClient, launchFor, serverName } from "./local/connect.js";
import { demo } from "./local/demo.js";
import { addMemory, memories, memory, readRecord, useMemory } from "./local/home.js";
import { claudeDirs, ingestClaude } from "./local/ingest.js";
import { check, publish, read, repoRoot } from "./local/project.js";
import { serveStdio } from "./local/stdio.js";
import { startServer } from "./serve.js";
import { verifyLedger } from "./services/ledger.js";

const usage = `mordant <command> [--memory <name>]

On your own machine:
  connect <app>                   Give an agent app its own memory here: ${Object.keys(CLIENTS).join(", ")},
                                  or any other name to get the setting to paste in
  open                            Open your mind in the browser, signed in
  demo                            Load a sample mind and watch the recall rule work
  ingest claude [folder...]       Bring in Claude Code sessions, from your Claude folders or the ones you name.
                                  --dry-run counts them without bringing anything in
  status                          Say whether Mordant is running and which apps are connected
  start [--keep]                  Start in the background. It stops after 30 quiet minutes unless --keep
  stop                            Stop the background server
  serve                           Run in the foreground, for an app that starts Mordant as its child (docs/child-process.md)
  mcp <agent>                     Speak MCP on stdin and stdout. Agent apps run this; you don't need to

A project's memory in its repository (docs/memory-files.md), run inside the repository:
  project publish <mind>          Write the project mind's memories that are not in .memory/ yet. Commits nothing
  project read                    Read .memory/ into a read-only mind of its own here. Only for a repository you trust
  project check                   Check .memory/ with no server, for CI. Fails on a broken file, passes with warnings

More than one memory (each has its own data, server and agents):
  memories                        List them
  new <name>                      Make one
  use <name>                      Make one the default
  --memory <name>, -m             Work on that one. MORDANT_MEMORY does the same

Files follow the XDG folders: data in ~/.local/share/mordant, settings in ~/.config/mordant,
logs in ~/.local/state/mordant. MORDANT_HOME keeps all of it in one folder.

On a server (DATABASE_URL or DATA_DIR, see docs/self-hosting.md):
  migrate                         Apply database migrations and exit
  verify-ledger <tenant-id>       Check a tenant's hash-chained event log
  tenants                         List tenants and their plans`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { keep: { type: "boolean" }, memory: { type: "string", short: "m" }, "dry-run": { type: "boolean" } },
});
const [cmd, arg, ...rest] = positionals;
/** The memory this command works on. Only `mcp` may not make the default one: an agent app never sets anything up. */
const mem = (opts?: { create: boolean }) => memory(values.memory, process.env, opts);

const openInBrowser = (url: string) => {
  const [bin, ...args] = platform() === "darwin" ? ["open", url] : platform() === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  spawn(bin!, args, { stdio: "ignore", detached: true }).on("error", () => console.log(`Open ${url} in your browser.`)).unref();
};

/** Commands for a server someone operates. They open the database themselves, so the server must not be running on an embedded one. */
async function onDatabase(fn: (ctx: Awaited<ReturnType<typeof createContext>>) => Promise<void>) {
  const ctx = await createContext();
  try {
    await fn(ctx);
  } finally {
    await ctx.db.close();
  }
}

const commands: Record<string, () => Promise<void>> = {
  help: async () => console.log(usage),

  // What `start` and `mcp` launch in the background. One per data folder: a second one finds the folder taken and leaves.
  serve: async () => {
    // Asked to stop while still starting, it finishes starting and then closes, so nothing is left half done.
    let stopping = false;
    let server: Awaited<ReturnType<typeof startServer>> = null;
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => ((stopping = true), void server?.close()));
    server = await startServer(localConfig(mem()));
    if (!server) return console.error("Mordant is already running on this data folder.");
    // One line a parent program can wait for. The port is the one chosen, so MORDANT_PORT=0 works. See docs/child-process.md.
    if (stopping) void server.close();
    else console.log(JSON.stringify({ ready: true, url: `http://127.0.0.1:${server.port}` }));
    await server.closed;
  },
  start: async () => {
    // A running server keeps the quiet time it was started with, so --keep starts it afresh.
    if (values.keep) await stop(mem().home);
    console.log(`Mordant is running at ${await ensureRunning(mem(), { keep: values.keep })}`);
  },
  stop: async () => console.log((await stop(mem().home)) ? "Mordant stopped." : "Mordant was not running."),
  status: async () => {
    const m = mem();
    const url = await running(m.home);
    console.log(url ? `Mordant is running at ${url}` : "Mordant is not running. It starts when an agent or a command needs it.");
    console.log(`Memory: ${m.name}\nData: ${m.home}`);
    const agents = Object.keys(readRecord(m.home, "cli")?.agents ?? {});
    console.log(agents.length ? `Connected: ${agents.join(", ")}` : "No agent app is connected yet. Run `mordant connect <app>`.");
  },
  memories: async () => {
    const { default: chosen, all } = memories();
    if (!all.length) return console.log("No memory yet. The first command that needs one makes it.");
    for (const m of all) console.log(`${m.name === chosen ? "*" : " "} ${m.name.padEnd(16)} ${(await running(m.home)) ? "running" : "stopped"}  ${m.home}`);
  },
  new: async () => {
    if (!arg) throw new Error("Name the memory, as in `mordant new work`.");
    const m = addMemory(arg);
    console.log(`Made the memory ${m.name} in ${m.home}. Use it with --memory ${m.name}, or make it the default with \`mordant use ${m.name}\`.`);
  },
  use: async () => {
    if (!arg) throw new Error("Name the memory, as in `mordant use work`.");
    useMemory(arg);
    console.log(`Commands now work on ${arg} unless they name another. Apps already connected keep the memory they were given.`);
  },
  ingest: async () => {
    if (arg !== "claude") throw new Error("Say what to bring in. Today that is `mordant ingest claude [folder...]`.");
    const places = rest.length ? rest : claudeDirs();
    if (!places.length) throw new Error("Found no Claude folder with sessions. Name one, as in `mordant ingest claude ~/.claude`.");
    const m = mem();
    const dry = values["dry-run"];
    console.log(`${dry ? "Counting" : "Bringing in"} Claude Code sessions from ${places.join(", ")} ${dry ? "for" : "into"} the memory ${m.name}.`);
    const r = await ingestClaude(await ownerApi(m), m, places, { dryRun: dry });
    const skipped = [r.known && `${r.known} already here`, r.empty && `${r.empty} with nothing said`].filter(Boolean).join(", ");
    console.log(`${dry ? "Would bring in" : "Brought in"} ${r.added} sessions${r.grown ? ` and what was added to ${r.grown} more` : ""}, from ${r.files} files${skipped ? ` (${skipped})` : ""}.`);
    if (!dry && r.added + r.grown) console.log("Each is an episode in your private channel, with the exact words kept. Ask a connected agent to consolidate to turn them into lasting facts.");
  },
  open: async () => {
    const m = mem();
    const api = await ownerApi(m);
    const { code } = await api.send<{ code: string }>("/v1/auth/handoff", {});
    // The code works once, for a minute. It goes to the browser in a page only this user can read, not on a
    // command line, where others on the machine could see it. In the address it rides in the fragment, which is never sent to a server.
    const page = join(m.home, "open.html");
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>Mordant</title><meta http-equiv="refresh" content="0;url=${api.url}/#handoff=${code}">\n`, { mode: 0o600 });
    openInBrowser(pathToFileURL(page).href);
    console.log(`Opening ${api.url}`);
  },
  connect: async () => {
    if (!arg) throw new Error(`Name the app to connect: ${Object.keys(CLIENTS).join(", ")}, or any other name.`);
    const m = mem();
    await ensureAgent(m, arg);
    console.log(connectClient(arg, launchFor(arg, m.name), serverName(m.name)));
  },
  demo: async () => {
    await demo(await ownerApi(mem()));
    console.log("\nRun `mordant open` to walk through this mind in the browser.");
  },
  project: async () => {
    const say = (line: string) => console.log(line);
    if (arg === "check") {
      if (!check(repoRoot(), say)) process.exitCode = 1;
    } else if (arg === "publish") {
      if (!rest[0]) throw new Error("Name the project mind, as in `mordant project publish Orchard`.");
      await publish(await ownerApi(mem()), repoRoot(), rest[0], say);
    } else if (arg === "read") {
      await read(await ownerApi(mem()), repoRoot(), say);
    } else throw new Error("Say what to do: `mordant project publish <mind>`, `mordant project read` or `mordant project check`.");
  },
  mcp: async () => {
    if (!arg) throw new Error("Name the agent, as in `mordant mcp claude-desktop`. `mordant connect` writes this for you.");
    const m = mem({ create: false });
    await serveStdio({ url: () => ensureRunning(m), token: () => agentToken(m.home, arg) }).closed;
  },

  migrate: () => onDatabase(async () => console.log("migrations applied")),
  "verify-ledger": () =>
    onDatabase(async (ctx) => {
      if (!arg) throw new Error("tenant id required");
      const broken = await verifyLedger(ctx.db, arg);
      console.log(broken === null ? "ledger intact" : `ledger broken at seq ${broken}`);
      process.exitCode = broken === null ? 0 : 2;
    }),
  tenants: () =>
    onDatabase(async (ctx) => console.table(await ctx.db.query("select id, name, plan, created_at from tenant order by created_at"))),
};

const run = commands[cmd ?? "help"];
if (!run) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    await run();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
