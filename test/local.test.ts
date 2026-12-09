import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentToken, ensureAgent, localConfig, ownerApi, running, stop } from "../src/local/client.js";
import { launchFor, writeServerEntry } from "../src/local/connect.js";
import { demo } from "../src/local/demo.js";
import { readRecord } from "../src/local/home.js";
import { serveStdio, type Upstream } from "../src/local/stdio.js";
import { startServer, type Running } from "../src/serve.js";

const tmp = mkdtempSync(join(tmpdir(), "mordant-local-"));
const home = join(tmp, "home");
/** Port 0 lets the system pick a free one, so the tests never fight over a port. */
const config = (dir: string, env: Record<string, string> = {}) => localConfig(dir, { MORDANT_PORT: "0", ...env });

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
  it("makes its owner before it listens, so nobody else can sign up", async () => {
    const meta = await (await fetch(`${url}/v1/meta`)).json();
    expect(meta).toMatchObject({ local: true, signup_open: false });
    const stranger = await fetch(`${url}/v1/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "eve@example.com", password: "a long enough password", name: "Eve" }),
    });
    expect(stranger.status).toBe(403);
    expect((await (await ownerApi(home)).get<{ role: string }>("/v1/me")).role).toBe("owner");
  });

  it("signs the browser in with a code that works once", async () => {
    const api = await ownerApi(home);
    const { code } = await api.send<{ code: string }>("/v1/auth/handoff", {});
    const redeem = (c: string) =>
      fetch(`${url}/v1/auth/handoff/redeem`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c }) });
    const first = await redeem(code);
    const { token } = (await first.json()) as { token: string };
    expect((await fetch(`${url}/v1/me`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await redeem(code)).status).toBe(401);
    expect((await redeem("mdt_code_guess")).status).toBe(401);
    // Asking for a code takes the owner's session.
    expect((await fetch(`${url}/v1/auth/handoff`, { method: "POST" })).status).toBe(401);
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

describe("connecting an agent", () => {
  it("issues one grant per agent name and reuses it", async () => {
    expect(agentToken(home, "cursor")).toBeNull();
    const token = await ensureAgent(home, "cursor");
    expect(agentToken(home, "cursor")).toBe(token);
    expect(await ensureAgent(home, "cursor")).toBe(token);
    const api = await ownerApi(home);
    const grants = await api.get<{ default_channel_id: string; details: { actions: string[] } }[]>("/v1/grants");
    expect(grants).toHaveLength(1);
    // Least privilege: the server's default grant, which cannot forget, bound to the owner's private channel.
    expect(grants[0]).toMatchObject({ default_channel_id: api.privateChannelId, details: { actions: ["recall", "remember"] } });
  });

  it("issues a new grant only when connect is run again after a revoke", async () => {
    const before = await ensureAgent(home, "cursor");
    const api = await ownerApi(home);
    await api.send(`/v1/grants/${readRecord(home, "cli")!.agents.cursor!.grantId}`, undefined, "DELETE");
    const up: Upstream = { url: async () => url, token: () => agentToken(home, "cursor") };
    const [refused] = await overStdio(up, [{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(refused!.error!.message).toMatch(/mordant connect/);
    expect(agentToken(home, "cursor")).toBe(before);
    expect(await ensureAgent(home, "cursor")).not.toBe(before);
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
    expect(launchFor("cursor", join(tmp, "mordant-bin"), "/nowhere/node", {})).toEqual({ command: "npx", args: ["-y", "mordant", "mcp", "cursor"] });
    writeFileSync(join(tmp, "cli.js"), "");
    expect(launchFor("cursor", join(tmp, "cli.js"), "/usr/bin/node", {}).command).toBe("/usr/bin/node");
    // A home named when connecting goes into the app's setting, so the app finds the same copy.
    expect(launchFor("cursor", join(tmp, "cli.js"), "/usr/bin/node", { MORDANT_HOME: "/elsewhere" }).env).toEqual({ MORDANT_HOME: "/elsewhere" });
  });
});

describe("mordant mcp", () => {
  it("passes an agent's calls to the server and its answers back", async () => {
    await ensureAgent(home, "claude-desktop");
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
    const api = await ownerApi(home);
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
    const api = await ownerApi(home);
    const count = async () => (await api.get<{ items: unknown[] }>("/v1/mind?limit=100")).items?.length;
    const before = await count();
    const lines: string[] = [];
    await demo(api, (l) => lines.push(l));
    expect(lines.join("\n")).not.toContain("Loaded a sample mind");
    expect(await count()).toBe(before);
    expect((await api.get<unknown[]>("/v1/channels")).length).toBe(3);
  });
});
