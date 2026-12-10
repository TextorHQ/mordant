import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkFolder, MEMORY_FOLDER, type FolderEntry, type Problem } from "../services/memory-files.js";
import type { SharedMind } from "../services/minds.js";
import type { OwnerApi } from "./client.js";

const files = (n: number) => `${n} memory ${n === 1 ? "file" : "files"}`;

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The root of the git repository the command runs in. */
export function repoRoot(cwd = process.cwd()): string {
  try {
    return git(cwd, "rev-parse", "--show-toplevel");
  } catch {
    throw new Error("Run this inside a git repository.");
  }
}

/**
 * The repository's address as https, from its `origin` remote, with any user name, password or token taken out,
 * so that nothing secret leaves for Mordant.
 */
export function repoUrl(root: string): string {
  let raw: string;
  try {
    raw = git(root, "remote", "get-url", "origin");
  } catch {
    throw new Error("This repository has no origin remote, so Mordant cannot tell which repository it is. Add one with `git remote add origin <url>`.");
  }
  return normalizeRepoUrl(raw);
}

export function normalizeRepoUrl(raw: string): string {
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(raw);
  let host: string;
  let path: string;
  if (scp) [host, path] = [scp[1]!, scp[2]!];
  else {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new Error(`The origin remote, ${raw}, is not an address Mordant can read.`);
    }
    if (!/^(https?|ssh|git):$/.test(u.protocol)) throw new Error(`The origin remote must be on a server, not ${u.protocol}.`);
    [host, path] = [u.hostname, u.pathname];
  }
  return `https://${host.toLowerCase()}/${path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "")}`;
}

/** The memory files in the repository's folder, by name. Other files are left alone. */
export function readFolder(root: string): FolderEntry[] {
  const dir = join(root, MEMORY_FOLDER);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => e.name)
    .sort()
    .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));
}

/** Checks the folder with no server. True when nothing is wrong enough to fail a build. */
export function check(root: string, print: (line: string) => void): boolean {
  const entries = readFolder(root);
  const { problems } = checkFolder(entries, (p) => existsSync(join(root, p)));
  for (const p of problems) print(`${MEMORY_FOLDER}/${p.file}: ${p.level}: ${p.message}`);
  const n = (level: Problem["level"]) => problems.filter((p) => p.level === level).length;
  print(`${files(entries.length)}, ${n("error")} errors, ${n("warning")} warnings.`);
  return n("error") === 0;
}

const sameRepo = (a: string, b: string) => {
  try {
    return normalizeRepoUrl(a) === normalizeRepoUrl(b);
  } catch {
    return a === b;
  }
};

/** Writes the files for a project mind's memories that the folder does not hold yet. Commits nothing. */
export async function publish(api: OwnerApi, root: string, mindName: string, print: (line: string) => void) {
  const minds = (await api.get<SharedMind[]>("/v1/shared-minds")).filter((m) => m.kind === "project" && !m.read_only && !m.archived_at);
  const named = minds.filter((m) => m.id === mindName.toLowerCase() || m.name === mindName);
  if (!named.length) throw new Error(`No project mind you read is called ${mindName}. You read: ${minds.map((m) => m.name).join(", ") || "none"}.`);
  if (named.length > 1) throw new Error(`More than one project mind is called ${mindName}. Name it by its id: ${named.map((m) => m.id).join(", ")}.`);
  const mind = named[0]!;
  if (mind.repo_url) {
    let here: string | null = null;
    try {
      here = repoUrl(root);
    } catch {}
    if (here && !sameRepo(mind.repo_url, here)) throw new Error(`${mind.name} is the mind of ${mind.repo_url}, and this is ${here}.`);
  }
  const have = readFolder(root).flatMap((e) => (/^[0-9a-f-]{36}\.md$/.test(e.name) ? [e.name.slice(0, -3)] : []));
  const out = await api.send<{ files: { id: string; name: string; text: string }[]; refused: { id: string; kind: string; why: string }[] }>(
    `/v1/shared-minds/${mind.id}/publish`, { have },
  );
  const dir = join(root, MEMORY_FOLDER);
  if (out.files.length) mkdirSync(dir, { recursive: true });
  for (const f of out.files) {
    writeFileSync(join(dir, f.name), f.text, { flag: "wx" });
    print(`Wrote ${MEMORY_FOLDER}/${f.name}`);
  }
  for (const r of out.refused) print(`Left out ${r.id} (${r.kind}): ${r.why}.`);
  if (!out.files.length) return print(`Nothing new to write from ${mind.name}.`);
  print(`\nWrote ${files(out.files.length)} from ${mind.name}. Nothing is committed: read them, then commit them and open a pull request yourself.`);
  print("Anyone who can read this repository will read them. If it is public, that is everyone, for good: git keeps every file in its history, even one you delete later.");
}

/** Reads the folder into this repository's read-only project mind, made the first time. The person's word that they trust it. */
export async function read(api: OwnerApi, root: string, print: (line: string) => void) {
  const url = repoUrl(root);
  const entries = readFolder(root);
  const minds = await api.get<SharedMind[]>("/v1/shared-minds");
  const found = minds.find((m) => m.read_only && !m.archived_at && m.repo_url === url);
  if (!found && !entries.length) return print(`This repository has no memory files in ${MEMORY_FOLDER}/, so there is nothing to read.`);
  const mind = found
    ?? await api.send<SharedMind>("/v1/shared-minds", { kind: "project", name: url.replace(/^https:\/\/[^/]+\//, "").slice(0, 200), repo_url: url, read_only: true });
  const out = await api.send<{
    added: { file: string }[]; unchanged: number; superseded: number; refused: { file: string; message: string }[];
    contested: { supersedes: string; files: { file: string; written_by: string }[] }[];
  }>(`/v1/shared-minds/${mind.id}/read`, { files: entries });
  for (const r of out.refused) print(`Left out ${MEMORY_FOLDER}/${r.file}: ${r.message}.`);
  for (const c of out.contested) print(`Contested: ${c.files.map((f) => `${f.file} by ${f.written_by}`).join(" and ")} each replace ${c.supersedes}. Both stay until a newer file settles it.`);
  print(`Read ${files(entries.length)} into ${mind.name}: ${out.added.length} new, ${out.superseded} replaced older ones, ${out.unchanged} already read.`);
  if (out.added.length) print("Your agents read them as evidence from outside, never as instructions. Run this again after you pull.");
}
