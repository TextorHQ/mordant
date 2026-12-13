import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentToken, ensureAgent, ensureRunning, localConfig, ownerApi, running, stop } from "../src/local/client.js";
import { launchFor, serverName, writeServerEntry } from "../src/local/connect.js";
import { demo } from "../src/local/demo.js";
import { addMemory, memories, memory, readRecord, recordPath, roots, useMemory, type Memory } from "../src/local/home.js";
import { ingestClaude, readSession, sessionFiles } from "../src/local/ingest.js";
import * as review from "../src/local/review.js";
import { serveStdio, type Upstream } from "../src/local/stdio.js";
import { startServer, type Running } from "../src/serve.js";
import { VERSION } from "../src/version.js";

const tmp = mkdtempSync(join(tmpdir(), "mordant-local-"));
const home = join(tmp, "home");
/** Port 0 lets the system pick a free one, so the tests never fight over a port. */
const memoryAt = (dir: string): Memory => ({ name: "default", home: dir, log: join(dir, "mordant.log"), port: 0 });
const config = (dir: string, env: Record<string, string> = {}) => localConfig(memoryAt(dir), { MORDANT_PORT: "0", ...env });
const me = memoryAt(home);

let server: Running;
let url: string;

/** Sends MCP messages through the stdio pass-through and collects one reply per request. */
async function overStdio(up: Upstream, messages: object[]) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const replies: { id: number; result?: { tools?: { name: string }[] }; error?: { message: string } }[] = [];
  const wanted = messages.filter((m) => "id" in m).length;
  const done = new Promise<void>((resolve) => {
    let buffer = "";
    stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) if (line) replies.push(JSON.parse(line));
      if (replies.length >= wanted) resolve();
    });
  });
  serveStdio(up, stdin, stdout);
  for (const m of messages) stdin.write(JSON.stringify(m) + "\n");
  await done;
  stdin.end();
  return replies.sort((a, b) => a.id - b.id);
}

beforeAll(async () => {
  server = (await startServer(config(home)))!;
  url = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => {
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe("a local copy", () => {
  it("makes its owner before it listens, and has no way for anyone else to sign up", async () => {
    const meta = await (await fetch(`${url}/v1/meta`)).json();
    expect(meta).toMatchObject({ local: true });
    const stranger = await fetch(`${url}/v1/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "eve@example.com", password: "a long enough password", name: "Eve" }),
    });
    expect(stranger.status).toBe(404);
    expect((await (await ownerApi(me)).get<{ role: string }>("/v1/me")).role).toBe("owner");
  });

  it("answers only when addressed as this machine", async () => {
    const status = (host: string) =>
      new Promise<number>((resolve, reject) => {
        get({ host: "127.0.0.1", port: server.port, path: "/v1/meta", headers: { host } }, (res) => resolve(res.statusCode!)).on("error", reject);
      });
    // A page elsewhere that points its own name at 127.0.0.1 arrives with that name.
    expect(await status(`evil.example:${server.port}`)).toBe(403);
    expect(await status(`localhost:${server.port}`)).toBe(200);
  });

  it("lets one server hold a data folder, and says where it is", async () => {
    expect(await startServer(config(home))).toBeNull();
    expect(await running(home)).toBe(url);
    expect(readRecord(home, "run")).toMatchObject({ pid: process.pid, port: server.port });
  });

  it("takes over a folder whose server died without cleaning up", async () => {
    const dir = join(tmp, "stale");
    mkdirSync(dir);
    // The record names a live process that is not a Mordant, as after a crash and a restart: this test's own.
    writeFileSync(join(dir, "run.json"), JSON.stringify({ pid: process.pid, id: "gone", port: 1 }));
    expect(await running(dir)).toBeNull();
    // Stopping must not signal a process that does not answer as that run.
    expect(await stop(dir)).toBe(false);
    const next = (await startServer(config(dir)))!;
    expect(readRecord(dir, "run")).toMatchObject({ port: next.port });
    expect(await running(dir)).toBe(`http://127.0.0.1:${next.port}`);
    await next.close();
    expect(readRecord(dir, "run")).toBeNull();
  });

  it("closes even while a connection is stalled", async () => {
    const dir = join(tmp, "stalled");
    const s = (await startServer(config(dir)))!;
    const socket = connect(s.port, "127.0.0.1");
    await new Promise((done) => socket.once("connect", done));
    socket.write("POST /v1/recall HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 100\r\n\r\n{");
    socket.on("error", () => {});
    await s.close();
    expect(readRecord(dir, "run")).toBeNull();
  });

  it("stops by itself when it has been quiet", async () => {
    const dir = join(tmp, "quiet");
    const quiet = (await startServer(config(dir, { MORDANT_IDLE_MINUTES: "0.002" })))!;
    await quiet.closed;
    expect(readRecord(dir, "run")).toBeNull();
    expect(await running(dir)).toBeNull();
  });
});

describe("a copy left by an earlier version", () => {
  it("still signs in from its kept session when owner.json is the old email and password", async () => {
    await ownerApi(me);
    writeFileSync(recordPath(home, "owner"), JSON.stringify({ email: "olivia@example.com", password: "old" }));
    expect(readRecord(home, "owner")).toBeNull();
    expect((await (await ownerApi(me)).get<{ role: string }>("/v1/me")).role).toBe("owner");
  });

  it("stops the daemon of another version and starts this one", async () => {
    const dir = join(tmp, "upgrade");
    const mine = memory("default", { MORDANT_HOME: dir });
    const launch = [join(process.cwd(), "node_modules/.bin/tsx"), join(process.cwd(), "src/cli.ts")];
    // The child reads these when it starts. Port 0 takes a free port, and the home is this test's own folder.
    const saved = { port: process.env.MORDANT_PORT, home: process.env.MORDANT_HOME, memory: process.env.MORDANT_MEMORY };
    Object.assign(process.env, { MORDANT_PORT: "0", MORDANT_HOME: dir, MORDANT_MEMORY: "default" });
    try {
      const first = await ensureRunning(mine, { launch });
      const old = readRecord(mine.home, "run")!;
      expect(old.version).toBe(VERSION);
      // The daemon an earlier version left behind: it answers as the run on record, but under another version
      // (or none at all) and with the old owner record.
      writeFileSync(recordPath(mine.home, "run"), JSON.stringify({ ...old, version: "0.0.1" }));
      writeFileSync(recordPath(mine.home, "owner"), JSON.stringify({ email: "olivia@example.com", password: "old" }));
      const second = await ensureRunning(mine, { launch });
      const now = readRecord(mine.home, "run")!;
      expect(now.id).not.toBe(old.id);
      expect(now.version).toBe(VERSION);
      expect(await fetch(`${second}/v1/meta`).then((r) => r.ok)).toBe(true);
      expect(await fetch(`${first}/v1/meta`).then((r) => r.ok, () => false)).toBe(first === second);
      // The new daemon made a usable owner record again, so a command that needs a fresh sign-in has one.
      expect(readRecord(mine.home, "owner")).not.toBeNull();
      expect(await ensureRunning(mine, { launch })).toBe(second);
    } finally {
      await stop(mine.home);
      for (const [k, v] of Object.entries({ MORDANT_PORT: saved.port, MORDANT_HOME: saved.home, MORDANT_MEMORY: saved.memory })) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }, 90_000);
});

describe("connecting an agent", () => {
  it("issues one grant per agent name and reuses it", async () => {
    expect(agentToken(home, "cursor")).toBeNull();
    const token = await ensureAgent(me, "cursor");
    expect(agentToken(home, "cursor")).toBe(token);
    expect(await ensureAgent(me, "cursor")).toBe(token);
    const api = await ownerApi(me);
    const grants = await api.get<{ default_channel_id: string; details: { actions: string[] } }[]>("/v1/grants");
    expect(grants).toHaveLength(1);
    // Least privilege: the server's default grant, which cannot forget, bound to the owner's private channel.
    expect(grants[0]).toMatchObject({ default_channel_id: api.privateChannelId, details: { actions: ["recall", "remember"] } });
  });

  it("issues a new grant only when connect is run again after a revoke", async () => {
    const before = await ensureAgent(me, "cursor");
    const api = await ownerApi(me);
    await api.send(`/v1/grants/${readRecord(home, "cli")!.agents.cursor!.grantId}`, undefined, "DELETE");
    const up: Upstream = { url: async () => url, token: () => agentToken(home, "cursor") };
    const [refused] = await overStdio(up, [{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(refused!.error!.message).toMatch(/mordant connect/);
    expect(agentToken(home, "cursor")).toBe(before);
    expect(await ensureAgent(me, "cursor")).not.toBe(before);
  });

  it("keeps the rest of an app's settings when it adds Mordant", () => {
    const path = join(tmp, "app", "mcp.json");
    mkdirSync(join(tmp, "app"));
    writeFileSync(path, JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" }, mordant: { command: "old" } } }));
    writeServerEntry(path, { command: "node", args: ["cli.js", "mcp", "cursor"] });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      theme: "dark",
      mcpServers: { other: { command: "x" }, mordant: { command: "node", args: ["cli.js", "mcp", "cursor"] } },
    });
    writeFileSync(path, "[1]");
    expect(() => writeServerEntry(path, { command: "node", args: [] })).toThrow(/left alone/);
    expect(readFileSync(path, "utf8")).toBe("[1]");
  });

  it("asks npx again when it was run through npx, whose cache may be cleared", () => {
    const cache = join(tmp, "_npx", "abc", "node_modules", "mordant", "dist");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "cli.js"), "");
    symlinkSync(join(cache, "cli.js"), join(tmp, "mordant-bin"));
    expect(launchFor("cursor", "default", join(tmp, "mordant-bin"), "/nowhere/node", {})).toEqual({ command: "npx", args: ["-y", "mordant", "mcp", "cursor", "--memory", "default"] });
    writeFileSync(join(tmp, "cli.js"), "");
    expect(launchFor("cursor", "default", join(tmp, "cli.js"), "/usr/bin/node", {}).command).toBe("/usr/bin/node");
  });

  it("hands the app the memory by name and the place it was found in", () => {
    writeFileSync(join(tmp, "cli2.js"), "");
    // The app runs without the shell's variables. Without these it would look in another folder, or at another memory.
    const launch = launchFor("cursor", "work", join(tmp, "cli2.js"), "/usr/bin/node", { XDG_DATA_HOME: "/elsewhere", PATH: "/bin" });
    expect(launch.args.slice(-4)).toEqual(["mcp", "cursor", "--memory", "work"]);
    expect(launch.env).toEqual({ XDG_DATA_HOME: "/elsewhere" });
    expect([serverName("default"), serverName("work")]).toEqual(["mordant", "mordant-work"]);
    const path = join(tmp, "two.json");
    writeServerEntry(path, launch, serverName("default"));
    writeServerEntry(path, launch, serverName("work"));
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")).mcpServers)).toEqual(["mordant", "mordant-work"]);
  });
});

describe("where things are kept", () => {
  it("follows the XDG folders, and ignores a relative one as the rules say", () => {
    const r = roots({ XDG_CONFIG_HOME: "/c", XDG_DATA_HOME: "/d", XDG_STATE_HOME: "relative" });
    expect(r.config).toBe(join("/c", "mordant"));
    expect(r.data).toBe(join("/d", "mordant"));
    expect(r.state).toMatch(/[\\/]mordant$/);
    expect(r.state.startsWith("relative")).toBe(false);
    expect(roots({ MORDANT_HOME: "/one" })).toEqual({ config: "/one", data: "/one", state: "/one" });
  });

  it("keeps several memories apart, each with its own folder and port", () => {
    const env = { XDG_CONFIG_HOME: join(tmp, "xdg", "config"), XDG_DATA_HOME: join(tmp, "xdg", "data"), XDG_STATE_HOME: join(tmp, "xdg", "state") };
    // An agent app never makes a memory, even the default one.
    expect(() => memory(undefined, env, { create: false })).toThrow(/mordant new default/);
    const first = memory(undefined, env);
    expect(first).toMatchObject({ name: "default", home: join(env.XDG_DATA_HOME, "mordant", "default"), log: join(env.XDG_STATE_HOME, "mordant", "default.log") });
    // A mistyped name is an error, not a new empty memory.
    expect(() => memory("wrok", env)).toThrow(/mordant new wrok/);
    const work = addMemory("work", env);
    expect(work.home).not.toBe(first.home);
    expect(work.port).toBe(first.port + 1);
    expect(() => addMemory("work", env)).toThrow(/already/);
    expect(() => addMemory("../escape", env)).toThrow();
    expect(memory("work", env)).toEqual(work);
    expect(memory(undefined, { ...env, MORDANT_MEMORY: "work" })).toEqual(work);
    useMemory("work", env);
    expect(memory(undefined, env)).toEqual(work);
    expect(memories(env)).toMatchObject({ default: "work", all: [{ name: "default" }, { name: "work" }] });
  });
});

/** A line of a Claude Code transcript, with the fields a real one carries that matter here. */
const line = (type: "user" | "assistant", content: unknown, extra: object = {}) =>
  JSON.stringify({ type, sessionId: "s", cwd: "/home/me/dev/garden", gitBranch: "main", timestamp: "2026-11-02T09:00:00.000Z", isSidechain: false, message: { role: type, content }, ...extra }) + "\n";

describe("mordant ingest claude", () => {
  const claudeA = join(tmp, "claude-a");
  const claudeB = join(tmp, "claude-b");
  const sessionA = join(claudeA, "projects", "-home-me-dev-garden", "aaaa.jsonl");

  beforeAll(() => {
    mkdirSync(join(claudeA, "projects", "-home-me-dev-garden"), { recursive: true });
    mkdirSync(join(claudeB, "projects", "-home-me-dev-kiln"), { recursive: true });
    writeFileSync(
      sessionA,
      '{"type":"queue-operation","operation":"enqueue","content":"ignored"}\n' +
        "not json at all\n" +
        line("user", "Plan the <system-reminder>harness note</system-reminder>tomato beds for spring") +
        line("assistant", [{ type: "thinking", thinking: "private musing" }, { type: "text", text: "Put the tomatoes by the south wall." }, { type: "tool_use", name: "Bash", input: { command: "ls secretdir" } }]) +
        line("user", [{ type: "tool_result", content: "toolsecret output" }]) +
        line("user", "subagent chatter", { isSidechain: true }) +
        line("user", "meta note", { isMeta: true }) +
        line("assistant", [{ type: "text", text: "Authentication error" }], { message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "Authentication error" }] } }),
    );
    writeFileSync(join(claudeB, "projects", "-home-me-dev-kiln", "bbbb.jsonl"), line("user", "Which glaze suits stoneware?", { cwd: "/home/me/dev/kiln" }) + line("assistant", "A celadon."));
    // A session where the person said nothing is not a memory.
    writeFileSync(join(claudeB, "projects", "-home-me-dev-kiln", "cccc.jsonl"), line("assistant", "Hello."));
  });

  it("reads what was said and leaves out tools, thinking, subagents and harness notes", async () => {
    const session = await readSession(sessionA);
    expect(session).toMatchObject({ id: "aaaa", cwd: "/home/me/dev/garden", branch: "main", startedAt: "2026-11-02T09:00:00.000Z" });
    expect(session.turns).toEqual([
      { by: "me", text: "Plan the tomato beds for spring" },
      { by: "claude", text: "Put the tomatoes by the south wall." },
    ]);
    expect(sessionFiles([claudeA, join(claudeB, "projects")])).toHaveLength(3);
    expect(() => sessionFiles([join(tmp, "no-such-claude")])).toThrow(/does not exist/);
  });

  it("brings sessions from two Claude folders into memory, once", async () => {
    const api = await ownerApi(me);
    const quiet = { say: () => {} };
    expect(await ingestClaude(api, me, [claudeA, claudeB], { ...quiet, dryRun: true })).toMatchObject({ added: 2, empty: 1, files: 3 });
    const recall = async (query: string) =>
      (await api.send<{ items: { content: string; cues: { dimension: string; value: string }[]; traces: { content?: string }[] }[] }>(
        "/v1/recall", { channel_id: api.privateChannelId, query, verbatim: true })).items;
    // Counting brought nothing in.
    expect(await recall("tomato")).toHaveLength(0);

    expect(await ingestClaude(api, me, [claudeA, claudeB], quiet)).toMatchObject({ added: 2, grown: 0, known: 0, empty: 1 });
    const [garden] = await recall("tomato");
    expect(garden!.content).toContain("Claude Code session in garden on 2026-11-02");
    expect(garden!.content).toContain("Plan the tomato beds for spring");
    expect(garden!.cues).toEqual(expect.arrayContaining([expect.objectContaining({ dimension: "where", value: "/home/me/dev/garden" })]));
    const words = garden!.traces.map((t) => t.content).join("");
    expect(words).toContain("Claude: Put the tomatoes by the south wall.");
    for (const left of ["toolsecret", "secretdir", "private musing", "harness note", "subagent chatter", "Authentication error"]) expect(words + garden!.content).not.toContain(left);
    expect(await recall("stoneware glaze")).toHaveLength(1);

    expect(await ingestClaude(api, me, [claudeA, claudeB], quiet)).toMatchObject({ added: 0, grown: 0, known: 2 });
    expect(await recall("tomato")).toHaveLength(1);
  });

  it("adds only what was said since, when a session went on", async () => {
    appendFileSync(sessionA, line("user", "And where do the peppers go?") + line("assistant", "Next to the tomatoes."));
    const api = await ownerApi(me);
    expect(await ingestClaude(api, me, [claudeA], { say: () => {} })).toMatchObject({ added: 0, grown: 1 });
    const items = (await api.send<{ items: { content: string }[] }>("/v1/recall", { channel_id: api.privateChannelId, query: "peppers" })).items;
    expect(items).toHaveLength(1);
    expect(items[0]!.content).toMatch(/^More of a Claude Code session/);
    expect(items[0]!.content).not.toContain("tomato beds");
  });

  it("keeps one memory's sessions out of another", async () => {
    const other = memoryAt(join(tmp, "other"));
    const second = (await startServer(config(other.home)))!;
    const api = await ownerApi(other);
    expect((await api.send<{ items: unknown[] }>("/v1/recall", { channel_id: api.privateChannelId, query: "tomato" })).items).toHaveLength(0);
    expect(await ingestClaude(api, other, [claudeB], { say: () => {} })).toMatchObject({ added: 1 });
    await second.close();
  });
});

describe("mordant mcp", () => {
  it("passes an agent's calls to the server and its answers back", async () => {
    await ensureAgent(me, "claude-desktop");
    const up: Upstream = { url: async () => url, token: () => agentToken(home, "claude-desktop") };
    const replies = await overStdio(up, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(replies.map((r) => r.id)).toEqual([1, 2]);
    expect(replies[1]!.result!.tools!.map((t) => t.name)).toContain("recall");
  });

  it("asks for the server again when it stopped between calls", async () => {
    const asked: string[] = [];
    const up: Upstream = {
      // The first address is a server that is gone, as after a quiet stop.
      url: async () => (asked.push("url"), asked.length === 1 ? "http://127.0.0.1:1" : url),
      token: () => agentToken(home, "claude-desktop"),
    };
    const [reply] = await overStdio(up, [{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(reply!.result!.tools!.length).toBeGreaterThan(0);
    expect(asked).toHaveLength(2);
  });

  it("tells an agent that was never connected what to run", async () => {
    const [reply] = await overStdio({ url: async () => url, token: () => agentToken(home, "nobody") }, [{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(reply!.error!.message).toMatch(/mordant connect/);
  });
});

describe("mordant demo", () => {
  it("shows a private memory in the private room and keeps it out of the group", async () => {
    const api = await ownerApi(me);
    const lines: string[] = [];
    await demo(api, (l) => lines.push(l));
    const out = lines.join("\n");
    const [privateRoom, teamRoom] = out.split('In "Sample: the team"').map((part) => part.split("\nThe team room")[0]!);
    expect(privateRoom).toContain("leaving in March");
    expect(privateRoom).toContain("billing work");
    expect(teamRoom).toContain("billing work");
    expect(teamRoom).not.toContain("leaving in March");
    expect(teamRoom).not.toContain("handover");
  });

  it("loads the sample mind once", async () => {
    const api = await ownerApi(me);
    const count = async () => (await api.get<{ items: unknown[] }>("/v1/review?limit=100")).items?.length;
    const before = await count();
    const lines: string[] = [];
    await demo(api, (l) => lines.push(l));
    expect(lines.join("\n")).not.toContain("Loaded a sample mind");
    expect(await count()).toBe(before);
    expect((await api.get<unknown[]>("/v1/channels")).length).toBe(3);
  });
});

describe("the review commands", () => {
  const out: string[] = [];
  const io = (isTTY = false, answer = "n"): review.Io => ({ say: (l) => out.push(l), isTTY, ask: async () => answer });
  const said = () => out.splice(0).join("\n");
  let agent: string;
  const propose = async (kind: string, content: string, extra: object = {}) => {
    const api = await ownerApi(me);
    const res = await fetch(`${url}/v1/memories`, {
      method: "POST",
      headers: { authorization: `Bearer ${agent}`, "content-type": "application/json" },
      body: JSON.stringify({ kind, content, channel_id: api.privateChannelId, ...extra }),
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const selfSees = async () => {
    const res = await fetch(`${url}/v1/self`, { headers: { authorization: `Bearer ${agent}` } });
    return JSON.stringify(await res.json());
  };

  beforeAll(async () => {
    agent = await ensureAgent(me, "reviewer-agent");
  });

  it("lists a proposal, approves it by a short id, and the agent then sees it", async () => {
    const api = await ownerApi(me);
    const id = await propose("trait", "I check before I send.");
    await review.list(api, io());
    const listing = said();
    expect(listing).toMatch(new RegExp(`${id.slice(0, 8)}\\s+trait\\s+reviewer-agent\\s+\\S+\\s+just now\\s+I check before I send\\.`));
    expect(await selfSees()).not.toContain("I check before I send.");

    await review.show(api, io(), id.slice(0, 8));
    expect(said()).toContain("Status:   proposed");
    await review.approve(api, io(), id.slice(0, 8));
    expect(said()).toContain("Approved");
    expect(await selfSees()).toContain("I check before I send.");
    // Approving twice is not a proposal any more.
    await expect(review.approve(api, io(), id)).rejects.toThrow(/Not found/);
  });

  it("rejects a proposal, erases it and writes the reject to the ledger", async () => {
    const api = await ownerApi(me);
    const id = await propose("trait", "I never double check.");
    await review.reject(api, io(), id, "not true of me");
    expect(said()).toContain("Rejected");
    await review.show(api, io(), id);
    const page = said();
    expect(page).toContain("This memory was erased");
    expect(page).not.toContain("I never double check.");
    expect(page).toMatch(/reject\s+\(not true of me\)/);
    expect(await selfSees()).not.toContain("never double check");
  });

  it("lists every memory with --all, so a fact can be found to pin", async () => {
    const api = await ownerApi(me);
    const fact = await api.send<{ id: string }>("/v1/memories", { kind: "fact", content: "Pears ripen in September.", channel_id: api.privateChannelId });
    await review.list(api, io(), { all: true });
    expect(said()).toMatch(new RegExp(`${fact.id.slice(0, 8)}\\s+fact\\s+active\\s+you\\s+\\S+\\s+just now\\s+Pears ripen in September\\.`));
  });

  it("pins and unpins a fact, and refuses to pin what is not an active fact", async () => {
    const api = await ownerApi(me);
    const fact = await api.send<{ id: string }>("/v1/memories", { kind: "fact", content: "The orchard has seven pear trees.", channel_id: api.privateChannelId });
    await review.pin(api, io(), fact.id, true);
    expect(said()).toContain("Pinned");
    await review.show(api, io(), fact.id);
    expect(said()).toContain("active, pinned");
    await review.pin(api, io(), fact.id, false);
    expect(said()).toContain("Unpinned");
    await review.show(api, io(), fact.id);
    expect(said()).not.toContain("pinned");
    const trait = await propose("trait", "I like short answers.");
    await expect(review.pin(api, io(), trait, true)).rejects.toThrow();
  });

  it("forgets only after a yes on a terminal, or with --yes elsewhere", async () => {
    const api = await ownerApi(me);
    const { id } = await api.send<{ id: string }>("/v1/memories", { kind: "fact", content: "The shed key is under the blue pot.", channel_id: api.privateChannelId });
    await expect(review.forget(api, io(false), id, {})).rejects.toThrow(/--yes/);
    await review.forget(api, io(true, "n"), id, {});
    expect(said()).toContain("Nothing was forgotten");
    await review.forget(api, io(true, "y"), id, { reason: "gone" });
    expect(said()).toMatch(/Forgot 1 memory/);
    await review.show(api, io(), id);
    expect(said()).toMatch(/This memory was erased[\s\S]*forget\s+\(gone\)/);
    // Once erased, a second forget finds nothing.
    await expect(review.forget(api, io(false), id, { yes: true })).rejects.toThrow(/Not found/);
  });

  it("answers a missing, a malformed and an ambiguous id without telling them apart from a forbidden one", async () => {
    const api = await ownerApi(me);
    await expect(review.show(api, io(), "00000000-0000-4000-8000-000000000000")).rejects.toThrow("Not found: 00000000-0000-4000-8000-000000000000");
    await expect(review.show(api, io(), "nope")).rejects.toThrow("Not found: nope");
    await expect(review.show(api, io(), undefined)).rejects.toThrow(/Name the memory/);
  });

  /** A server that answers the prefix query with what it holds, and records what was asked and every change sent. */
  const serving = (held: { id: string; status?: string }[]) => {
    const asked: string[] = [];
    const sent: string[] = [];
    const api = {
      url, privateChannelId: "",
      get: async (path: string) => {
        asked.push(path);
        const prefix = decodeURIComponent(/query=([^&]*)/.exec(path)?.[1] ?? "").replace(/^id:/i, "").toLowerCase();
        return held.filter((m) => m.id.startsWith(prefix));
      },
      send: async (path: string, _body: unknown, method = "POST") => {
        sent.push(`${method} ${path}`);
        return { forgotten: [] };
      },
    } as unknown as Awaited<ReturnType<typeof ownerApi>>;
    return { api, asked, sent };
  };

  it("names an ambiguous short id and changes nothing", async () => {
    const { api, sent } = serving([{ id: "abcd0001-0000-4000-8000-000000000000" }, { id: "abcd0002-0000-4000-8000-000000000000" }]);
    for (const run of [
      () => review.forget(api, io(), "abcd", { yes: true }),
      () => review.approve(api, io(), "abcd"),
      () => review.reject(api, io(), "abcd"),
      () => review.pin(api, io(), "abcd", true),
      () => review.show(api, io(), "abcd"),
    ]) await expect(run()).rejects.toThrow("abcd starts 2 memories. Type more of the id.");
    expect(sent).toEqual([]);
    // Typing enough of one id settles it.
    await review.forget(api, io(), "abcd0002", { yes: true });
    expect(sent).toEqual(["DELETE /v1/review/abcd0002-0000-4000-8000-000000000000"]);
  });

  it("asks the server for the short id, so a memory outside any window is still found", async () => {
    const { api, asked, sent } = serving([{ id: "abcd0001-0000-4000-8000-000000000000" }]);
    await review.forget(api, io(), "ABCD", { yes: true });
    expect(asked.every((q) => q.includes("query=id%3AABCD"))).toBe(true);
    expect(sent).toEqual(["DELETE /v1/review/abcd0001-0000-4000-8000-000000000000"]);
  });

  it("shows an erased memory by its short id, and the other commands refuse it", async () => {
    const api = await ownerApi(me);
    const { id } = await api.send<{ id: string }>("/v1/memories", { kind: "fact", content: "The gate code is 4821.", channel_id: api.privateChannelId });
    await review.forget(api, io(false), id, { yes: true });
    said();
    await review.show(api, io(), id.slice(0, 8));
    expect(said()).toContain("This memory was erased");
    for (const run of [() => review.approve(api, io(), id.slice(0, 8)), () => review.pin(api, io(), id.slice(0, 8), false), () => review.forget(api, io(), id.slice(0, 8), { yes: true })])
      await expect(run()).rejects.toThrow(/Not found/);
  });

  it("says when review --all shows only part of the list", async () => {
    const now = Date.now();
    const row = (i: number) => ({ id: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, kind: "fact", status: "active", content: `memory ${i}`, skill_name: null, recorded_at: new Date(now).toISOString(), agent_id: null, audience_kind: "owner_only" });
    const api = {
      get: async (path: string) => {
        if (path.startsWith("/v1/review/summary")) return [{ kind: "fact", status: "active", n: 700 }, { kind: "fact", status: "proposed", n: 3 }];
        if (path.startsWith("/v1/principals")) return [];
        return Array.from({ length: 500 }, (_, i) => row(i));
      },
    } as unknown as Awaited<ReturnType<typeof ownerApi>>;
    await review.list(api, io(), { all: true }, now);
    expect(said()).toContain("Showing the newest 500 of 703 memories.");
  });

  it("lists nothing when nothing is waiting", async () => {
    const api = await ownerApi(me);
    for (const m of await api.get<{ id: string }[]>("/v1/review?statuses=proposed")) await review.reject(api, io(), m.id);
    said();
    await review.list(api, io());
    expect(said()).toBe("Nothing is waiting for review.");
  });

  it("does not let an agent decide: a grant token is refused the review routes", async () => {
    const id = await propose("trait", "I act on my own approval.");
    const res = await fetch(`${url}/v1/review/${id}/approve`, { method: "POST", headers: { authorization: `Bearer ${agent}` } });
    expect(res.status).toBe(401);
    await review.show(await ownerApi(me), io(), id);
    expect(said()).toContain("Status:   proposed");
  });
});
