import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAgent, localConfig, ownerApi, type OwnerApi } from "../src/local/client.js";
import { memory, type Memory } from "../src/local/home.js";
import { normalizeRepoUrl } from "../src/local/project.js";
import { startServer, type Running } from "../src/serve.js";
import { checkFolder, MEMORY_FORMAT, parseMemoryFile, renderMemoryFile, type MemoryFile } from "../src/services/memory-files.js";
import type { Priming } from "../src/prime/contracts.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fact = (n: number, over: Partial<MemoryFile> = {}): MemoryFile =>
  ({ format: MEMORY_FORMAT, id: id(n), kind: "fact", written_by: "Ana", recorded: "2026-12-01", content: `Memory ${n}.`, ...over });
const entry = (f: MemoryFile) => ({ name: `${f.id}.md`, text: renderMemoryFile(f) });

describe("the memory file format", () => {
  it("reads back what it writes, quoting only what needs it", () => {
    const f = fact(1, { written_by: "Ana: build lead", about: ["src/db", "a, b.md"], source: "https://example.com/issues/4", supersedes: id(2) });
    const text = renderMemoryFile(f);
    expect(text).toContain('written_by: "Ana: build lead"\n');
    expect(text).toContain("source: https://example.com/issues/4\n");
    expect(parseMemoryFile({ name: `${f.id}.md`, text })).toEqual(f);
  });

  it("reads a list written as lines, and plain quoted values", () => {
    const text = `---\nformat: 1\nid: ${id(1)}\nkind: intent\nwritten_by: 'Ben O''Hara'\nrecorded: 2026-12-02\nabout:\n  - src\n  - docs/x.md\n---\nShip it by Friday.\n`;
    expect(parseMemoryFile({ name: `${id(1)}.md`, text })).toMatchObject({ kind: "intent", written_by: "Ben O'Hara", about: ["src", "docs/x.md"], content: "Ship it by Friday." });
  });

  it.each([
    ["no front matter", (t: string) => t.replace(/^---\n/, "")],
    ["no format", (t: string) => t.replace("format: 1\n", "")],
    ["a later format", (t: string) => t.replace("format: 1", "format: 2")],
    ["an unknown key", (t: string) => t.replace("kind:", "mood: calm\nkind:")],
    ["a kind about a self", (t: string) => t.replace("kind: fact", "kind: trait")],
    ["a bad date", (t: string) => t.replace("2026-12-01", "Dec 1")],
    ["an empty body", (t: string) => t.replace("Memory 1.", " ")],
    ["an email as the writer", (t: string) => t.replace("written_by: Ana", "written_by: ana@example.com")],
    ["an email in the words", (t: string) => t.replace("Memory 1.", "Write to ana@example.com.")],
    ["a key in the words", (t: string) => t.replace("Memory 1.", "The key is AKIAIOSFODNN7EXAMPLE.")],
    ["a path outside the repository", (t: string) => t.replace("kind:", "about: [../secrets]\nkind:")],
    ["a name that is not its id", (t: string) => t],
  ])("refuses a file with %s", (what, bend) => {
    const name = what === "a name that is not its id" ? `${id(9)}.md` : `${id(1)}.md`;
    expect(() => parseMemoryFile({ name, text: bend(renderMemoryFile(fact(1))) })).toThrow();
  });
});

describe("checking a folder", () => {
  const problems = (fs: MemoryFile[], exists?: (p: string) => boolean) =>
    checkFolder(fs.map(entry), exists).problems.map(({ file, level }) => ({ file, level }));

  it("passes a folder where each change is a new file", () => {
    expect(problems([fact(1), fact(2, { supersedes: id(1) }), fact(3, { supersedes: id(2) })])).toEqual([]);
  });

  it("fails on a supersedes that names no file, and on a loop", () => {
    expect(problems([fact(1, { supersedes: id(7) })])).toEqual([{ file: `${id(1)}.md`, level: "error" }]);
    expect(problems([fact(1, { supersedes: id(2) }), fact(2, { supersedes: id(1) })]).map((p) => p.level)).toEqual(["error", "error"]);
  });

  it("warns on two files that change one memory two ways, until a third settles it", () => {
    const rivals = [fact(1), fact(2, { supersedes: id(1) }), fact(3, { supersedes: id(1), written_by: "Ben" })];
    expect(problems(rivals)).toEqual([{ file: `${id(1)}.md`, level: "warning" }]);
    expect(checkFolder(rivals.map(entry)).problems[0]!.message).toContain("by Ana and");
    expect(problems([...rivals, fact(4, { supersedes: id(2) })])).toEqual([]);
  });

  it("warns on an about path that is gone, when it can look", () => {
    const f = fact(1, { about: ["src", "gone.md"] });
    expect(problems([f], (p) => p === "src")).toEqual([{ file: `${id(1)}.md`, level: "warning" }]);
    expect(problems([f])).toEqual([]);
  });
});

describe("the repository address", () => {
  it.each([
    ["https://github.com/Acme/Orchard.git", "https://github.com/Acme/Orchard"],
    ["git@github.com:Acme/Orchard.git", "https://github.com/Acme/Orchard"],
    ["ssh://git@GitHub.com:22/Acme/Orchard", "https://github.com/Acme/Orchard"],
    ["https://x-access-token:ghs_secret@github.com/Acme/Orchard/", "https://github.com/Acme/Orchard"],
  ])("reads %s as %s, with no credentials", (raw, want) => expect(normalizeRepoUrl(raw)).toBe(want));
});

describe("mordant project, end to end, between two Mordants", () => {
  const tmp = mkdtempSync(join(tmpdir(), "mordant-project-"));
  const repo = join(tmp, "orchard");
  const cli = resolve("src/cli.ts");
  const tsx = resolve("node_modules/.bin/tsx");
  const { MORDANT_MEMORY: _, ...outside } = process.env;
  const envOf = (who: string) => ({ ...outside, MORDANT_HOME: join(tmp, who) });
  const homes = { ana: envOf("ana"), ben: envOf("ben") };
  let servers: Running[] = [];
  let ana: { m: Memory; api: OwnerApi };
  let ben: { m: Memory; api: OwnerApi };
  let mindId: string;

  /** Runs the real command in the repository, and returns what it printed and how it ended. The servers run in this process, so it must not block. */
  const mordant = async (who: keyof typeof homes, ...args: string[]) => {
    try {
      const { stdout } = await promisify(execFile)(tsx, [cli, ...args], { cwd: repo, env: homes[who], encoding: "utf8" });
      return { out: stdout, code: 0 };
    } catch (err) {
      const e = err as { stdout: string; stderr: string; code: number };
      return { out: e.stdout + e.stderr, code: e.code };
    }
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@example.com", ...args], { cwd: repo, encoding: "utf8" });
  const start = async (env: NodeJS.ProcessEnv) => {
    const m = memory(undefined, env);
    servers.push((await startServer(localConfig(m, { MORDANT_PORT: "0" })))!);
    return { m, api: await ownerApi(m) };
  };
  const remember = (content: string, over: Record<string, unknown> = {}) =>
    ana.api.send<{ id: string }>("/v1/memories", { channel_id: ana.api.privateChannelId, kind: "fact", content, mind: mindId, ...over });

  beforeAll(async () => {
    mkdirSync(repo);
    git("init", "-q");
    git("remote", "add", "origin", "git@example.com:acme/orchard.git");
    writeFileSync(join(repo, "README.md"), "Orchard\n");
    ana = await start(homes.ana);
    ben = await start(homes.ben);
    mindId = (await ana.api.send<{ id: string }>("/v1/shared-minds", { kind: "project", name: "Orchard", repo_url: "https://example.com/acme/orchard" })).id;
  }, 60_000);
  afterAll(async () => {
    for (const s of servers) await s.close();
    servers = [];
    rmSync(tmp, { recursive: true, force: true });
  });

  it("publishes, checks, reads into a second Mordant, and primes an agent there with the memory and its source", async () => {
    const press = await remember("The quillcider press needs two people to lift.");
    const refused = await remember("Ask ana@example.com before moving the quillcider press.");

    const published = await mordant("ana", "project", "publish", "Orchard");
    expect(published.code).toBe(0);
    expect(published.out).toContain(`Wrote .memory/${press.id}.md`);
    expect(published.out).toContain(`Left out ${refused.id} (fact): it holds an email address.`);
    expect(published.out).toContain("If it is public, that is everyone, for good");
    expect(readdirSync(join(repo, ".memory"))).toEqual([`${press.id}.md`]);
    expect(git("status", "--porcelain")).toContain("?? .memory/");
    expect((await mordant("ana", "project", "publish", "Orchard")).out).toContain("Nothing new to write");

    // Both Mordants here belong to one login, so give the file a writer that Ben's account does not share.
    const pressFile = join(repo, ".memory", `${press.id}.md`);
    writeFileSync(pressFile, readFileSync(pressFile, "utf8").replace(/^written_by: .*$/m, "written_by: Ana Ruiz"));
    expect(await mordant("ana", "project", "check")).toMatchObject({ code: 0 });
    git("add", "-A");
    git("commit", "-qm", "docs: add the orchard's memory");

    const read = await mordant("ben", "project", "read");
    expect(read).toMatchObject({ code: 0 });
    expect(read.out).toContain("1 new, 0 replaced older ones, 0 already read");
    expect((await mordant("ben", "project", "read")).out).toContain("0 new, 0 replaced older ones, 1 already read");

    const token = await ensureAgent(ben.m, "tester");
    const prime = async (text: string) => (await (await fetch(`${ben.api.url}/v1/prime`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ event: { text } }),
    })).json()) as Priming;
    const p = await prime("Who lifts the quillcider press?");
    expect(p.cued.text).toContain('source="imported" trust="t4_untrusted"');
    expect(p.cued.text).toContain('mind="project" mind_name="acme/orchard"');
    expect(p.cued.text).toContain('by="person" author="Ana Ruiz" recorded=');
    expect(p.cued.items.find((i) => i.content.includes("quillcider"))!.source.author).toBe("Ana Ruiz");
    expect(p.cued.text).toContain("The quillcider press needs two people to lift.");
    expect(p.cued.text).not.toContain("ana@example.com");

    const next = await remember("The quillcider press now lifts with one person and the hoist.", { supersedes: press.id });
    await mordant("ana", "project", "publish", "Orchard");
    expect(readFileSync(join(repo, ".memory", `${next.id}.md`), "utf8")).toContain(`supersedes: ${press.id}`);
    expect((await mordant("ben", "project", "read")).out).toContain("1 new, 1 replaced older ones, 1 already read");
    const after = await prime("Who lifts the quillcider press?");
    expect(after.cued.text).toContain("hoist");
    // The old version is no longer a memory of the layer. The note says it replaced one, without the words, because an imported memory is untrusted (M5).
    expect(after.cued.items.map((i) => i.content).join("\n")).not.toContain("needs two people");
    expect(after.cued.items.find((i) => i.content.includes("hoist"))!.change).toBe("replaces an earlier memory");
  }, 120_000);

  it("fails the check on a broken file, and warns without failing on a contested memory", async () => {
    const dir = join(repo, ".memory");
    const [first] = readdirSync(dir);
    const old = first!.slice(0, -3);
    for (const [n, who] of [[51, "Ana"], [52, "Ben"]] as const) {
      writeFileSync(join(dir, `${id(n)}.md`), renderMemoryFile(fact(n, { supersedes: old, written_by: who })));
    }
    const warned = await mordant("ana", "project", "check");
    expect(warned.code).toBe(0);
    expect(warned.out).toContain("warning: contested");
    writeFileSync(join(dir, `${id(53)}.md`), renderMemoryFile(fact(53, { supersedes: id(99) })));
    const failed = await mordant("ana", "project", "check");
    expect(failed.code).toBe(1);
    expect(failed.out).toContain(`.memory/${id(53)}.md: error: supersedes ${id(99)}`);
  }, 60_000);

  it("refuses to publish a mind into another project's repository", async () => {
    await ana.api.send("/v1/shared-minds", { kind: "project", name: "Cider", repo_url: "https://example.com/acme/cider" });
    const out = await mordant("ana", "project", "publish", "Cider");
    expect(out.code).toBe(1);
    expect(out.out).toContain("is the mind of https://example.com/acme/cider");
  }, 60_000);
});
