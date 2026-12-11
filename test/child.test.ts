import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { localConfig } from "../src/local/client.js";
import { startServer } from "../src/serve.js";

// The real server as a parent program runs it: a foreground child, told what to do by its environment.
const tmp = mkdtempSync(join(tmpdir(), "mordant-child-"));
const secret = randomBytes(32).toString("base64url");
const cli = join(import.meta.dirname, "..", "src", "cli.ts");

let child: ReturnType<typeof spawn>;
let url: string;
let exited: Promise<number | null>;
const out: string[] = [];

beforeAll(async () => {
  child = spawn(process.execPath, ["--import", "tsx", cli, "serve"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, MORDANT_HOME: tmp, MORDANT_PORT: "0", MORDANT_IDLE_MINUTES: "0", MORDANT_BOOTSTRAP_SECRET: secret },
  });
  exited = new Promise((done) => child.once("exit", done));
  child.stderr!.on("data", (d: Buffer) => out.push(d.toString()));
  url = await new Promise<string>((resolve, reject) => {
    void exited.then((code) => reject(new Error(`exited with ${code}: ${out.join("")}`)));
    createInterface({ input: child.stdout! }).on("line", (line) => {
      out.push(line);
      try {
        const msg = JSON.parse(line) as { ready?: boolean; url: string };
        if (msg.ready) resolve(msg.url);
      } catch {}
    });
  });
}, 60_000);
afterAll(async () => {
  child.kill("SIGKILL");
  await exited;
  rmSync(tmp, { recursive: true, force: true });
});

const bootstrap = (body: unknown) =>
  fetch(`${url}/v1/auth/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("a local Mordant run as a child", () => {
  it("says which port it took, and takes it on 127.0.0.1", () => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
  });

  it("trades the secret for the owner's session", async () => {
    const res = await bootstrap({ secret });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const me = await fetch(`${url}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
    expect(await me.json()).toMatchObject({ role: "owner" });
  });

  it("refuses a wrong secret the way it refuses a missing one", async () => {
    const wrong = await bootstrap({ secret: secret.split("").reverse().join("") });
    const missing = await bootstrap({});
    const empty = await fetch(`${url}/v1/auth/bootstrap`, { method: "POST" });
    for (const res of [wrong, missing, empty]) expect(res.status).toBe(401);
    expect(await wrong.text()).toBe(await missing.text());
  });

  it("never prints the secret", () => {
    expect(out.join("\n")).not.toContain(secret);
  });

  it("stops cleanly on SIGTERM and leaves no run record", async () => {
    const run = join(tmp, "default", "run.json");
    expect(existsSync(run)).toBe(true);
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(existsSync(run)).toBe(false);
  });
});

describe("the bootstrap secret", () => {
  const local = { MORDANT_LOCAL: "1" };
  it("is refused outside local mode, and when short", () => {
    expect(() => loadConfig({ MORDANT_BOOTSTRAP_SECRET: "x".repeat(32) })).toThrow(/local mode/);
    expect(() => loadConfig({ ...local, MORDANT_BOOTSTRAP_SECRET: "short" })).toThrow(/at least 32/);
    expect(loadConfig({ ...local, MORDANT_BOOTSTRAP_SECRET: "x".repeat(32) }).local?.bootstrapSecret).toBe("x".repeat(32));
  });
});

describe("with no bootstrap secret set", () => {
  it("still trades the owner's own secret, from owner.json, for a session", async () => {
    const home = join(tmp, "none");
    const s = (await startServer(localConfig({ name: "default", home, log: join(home, "log"), port: 0 }, { MORDANT_PORT: "0" })))!;
    try {
      const { secret } = JSON.parse(readFileSync(join(home, "owner.json"), "utf8")) as { secret: string };
      const post = (body: unknown) =>
        fetch(`http://127.0.0.1:${s.port}/v1/auth/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await post({ secret })).status).toBe(200);
      expect((await post({ secret: "x".repeat(32) })).status).toBe(401);
    } finally {
      await s.close();
    }
  });
});
