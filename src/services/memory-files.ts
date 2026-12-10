import { z } from "zod";
import { WORLD_KINDS, type MemoryKind } from "../domain.js";
import { looksLikeSecret } from "./secrets.js";

/**
 * Memory files: a project's memories kept in its repository, one small file each, in `.memory/` at the root.
 * A file is never edited. A change is a new file that names the old one in `supersedes`. See docs/memory-files.md.
 */
export const MEMORY_FOLDER = ".memory";
/** Goes up when the format changes in a way an older reader would get wrong. */
export const MEMORY_FORMAT = "1";

export const looksLikeEmail = (s: string) => /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/.test(s);
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "must be a memory id in lower case");
const RepoPath = z.string().min(1).max(500)
  .refine((p) => !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.split(/[\\/]/).includes(".."), "must be a path inside the repository");

const MemoryFileShape = z.object({
  format: z.literal(MEMORY_FORMAT, { error: `must be ${MEMORY_FORMAT}` }),
  id: Uuid,
  kind: z.enum(WORLD_KINDS),
  written_by: z.string().trim().min(1).max(200).refine((s) => !looksLikeEmail(s), "must be a name, never an email address"),
  recorded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date, as 2026-12-10").refine((d) => !Number.isNaN(Date.parse(d)), "must be a real date"),
  supersedes: Uuid.optional(),
  about: z.array(RepoPath).max(50).optional(),
  source: z.string().url().max(500).refine((u) => /^https?:/.test(u), "must be an http or https address").optional(),
  content: z.string().trim().min(1, "the body holds the memory's words, and is empty").max(20_000),
}).strict();

export type MemoryFile = z.output<typeof MemoryFileShape>;
export type FileKind = MemoryFile["kind"];

/** A file as it sits in the folder: its name there and its text. */
export type FolderEntry = { name: string; text: string };
export type Problem = { file: string; level: "error" | "warning"; message: string };

export const fileName = (id: string) => `${id}.md`;

const KEY_ORDER = ["format", "id", "kind", "written_by", "recorded", "supersedes", "about", "source"] as const;

/** A value as plain text when it reads back the same, else as a JSON string, which the parser also takes. */
const scalar = (v: string) => (/^[^\s"'[\]{}#&*!|>%@`,-]/.test(v) && !/: | #|\n|,/.test(v) && v === v.trim() ? v : JSON.stringify(v));

export function renderMemoryFile(f: MemoryFile): string {
  const lines = ["---"];
  for (const key of KEY_ORDER) {
    const v = f[key];
    if (v === undefined) continue;
    lines.push(`${key}: ${Array.isArray(v) ? `[${v.map(scalar).join(", ")}]` : scalar(v)}`);
  }
  return `${lines.join("\n")}\n---\n${f.content.trim()}\n`;
}

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) return JSON.parse(v) as string;
  if (v.startsWith("'") && v.endsWith("'") && v.length > 1) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/** Splits a flow list, `[a, "b, c"]`, on commas outside quotes. */
function flowList(raw: string): string[] {
  const inner = raw.trim().slice(1, -1);
  const items: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"') cur += inner[++i] ?? "";
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      items.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) items.push(cur);
  return items.map(unquote);
}

/**
 * Reads one file: front matter of `key: value` lines (a list as `[a, b]` or as `- a` lines), then the memory's words.
 * Throws with what is wrong. The file's name must be its id.
 */
export function parseMemoryFile(entry: FolderEntry): MemoryFile {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(entry.text);
  if (!m) throw new Error("must start with front matter between two --- lines");
  const fields: Record<string, string | string[]> = {};
  let list: string[] | null = null;
  for (const line of m[1]!.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && list) {
      list.push(unquote(item[1]!));
      continue;
    }
    const kv = /^([a-z_]+):(?:\s+(.*))?$/.exec(line);
    if (!kv) throw new Error(`cannot read the line "${line.slice(0, 60)}"`);
    const [, key, value = ""] = kv;
    if (key! in fields) throw new Error(`names ${key} twice`);
    if (value.trim() === "") fields[key!] = list = [];
    else {
      list = null;
      fields[key!] = value.trim().startsWith("[") ? flowList(value) : unquote(value);
    }
  }
  const parsed = MemoryFileShape.safeParse({ ...fields, content: m[2] });
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    throw new Error(i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message);
  }
  if (fileName(parsed.data.id) !== entry.name) throw new Error(`is named for ${parsed.data.id}, so the file must be ${fileName(parsed.data.id)}`);
  if (parsed.data.supersedes === parsed.data.id) throw new Error("supersedes itself");
  const words = [parsed.data.content, parsed.data.written_by, parsed.data.source ?? "", ...(parsed.data.about ?? [])];
  if (words.some(looksLikeSecret)) throw new Error("holds something shaped like a key, token or password");
  if ([parsed.data.content, parsed.data.source ?? "", ...(parsed.data.about ?? [])].some(looksLikeEmail)) throw new Error("holds an email address");
  return parsed.data;
}

/**
 * Files that supersede the same memory while neither is superseded in turn: two people changed one memory in two ways.
 * `current` says whether a file still stands; by default, whether no file in the list supersedes it.
 */
export function contestedGroups(files: readonly MemoryFile[], current?: (f: MemoryFile) => boolean): { supersedes: string; files: MemoryFile[] }[] {
  const replaced = new Set(files.flatMap((f) => (f.supersedes ? [f.supersedes] : [])));
  const stands = current ?? ((f: MemoryFile) => !replaced.has(f.id));
  const bySuperseded = new Map<string, MemoryFile[]>();
  for (const f of files) if (f.supersedes && stands(f)) bySuperseded.set(f.supersedes, [...(bySuperseded.get(f.supersedes) ?? []), f]);
  return [...bySuperseded].filter(([, fs]) => fs.length > 1).map(([supersedes, fs]) => ({ supersedes, files: fs }));
}

/**
 * Checks a whole folder. Errors: a file that cannot be read, a `supersedes` that names no file here, a chain of
 * `supersedes` that loops. Warnings: contested memories, and an `about` path that `exists` says is gone.
 * Returns the files that passed, and every problem.
 */
export function checkFolder(entries: readonly FolderEntry[], exists?: (path: string) => boolean): { files: MemoryFile[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const read = new Map<string, MemoryFile>();
  const names = new Set(entries.map((e) => e.name));
  for (const e of entries) {
    try {
      const f = parseMemoryFile(e);
      read.set(f.id, f);
    } catch (err) {
      problems.push({ file: e.name, level: "error", message: (err as Error).message });
    }
  }
  const bad = new Set<string>();
  for (const f of read.values()) {
    if (f.supersedes && !names.has(fileName(f.supersedes))) {
      problems.push({ file: fileName(f.id), level: "error", message: `supersedes ${f.supersedes}, and no file here has that id` });
      bad.add(f.id);
      continue;
    }
    const seen = new Set([f.id]);
    for (let next = f.supersedes && read.get(f.supersedes); next; next = next.supersedes && read.get(next.supersedes)) {
      if (seen.has(next.id)) {
        problems.push({ file: fileName(f.id), level: "error", message: "its chain of supersedes loops back to itself" });
        bad.add(f.id);
        break;
      }
      seen.add(next.id);
    }
  }
  const files = [...read.values()].filter((f) => !bad.has(f.id));
  for (const g of contestedGroups(files)) {
    const who = g.files.map((f) => `${fileName(f.id)} by ${f.written_by}`).join(" and ");
    problems.push({ file: fileName(g.supersedes), level: "warning", message: `contested: ${who} each supersede it` });
  }
  if (exists) {
    for (const f of files) {
      for (const p of f.about ?? []) if (!exists(p)) problems.push({ file: fileName(f.id), level: "warning", message: `is about ${p}, which no longer exists` });
    }
  }
  return { files, problems };
}

/** A memory in a project mind, as far as publishing needs to know it. */
export type PublishCandidate = {
  kind: MemoryKind;
  content: string;
  subject_ids: readonly string[];
  source_refs: readonly unknown[];
  classification: string;
  /** The display name of the person it belongs to. */
  writer: string;
};

export const PUBLISH_REFUSALS = ["kind", "self", "about_people", "secret", "email", "sources", "classification", "writer"] as const;
export type PublishRefusal = (typeof PUBLISH_REFUSALS)[number];

const REFUSAL_WORDS: Record<PublishRefusal, string> = {
  self: "it is part of an agent's self, which stays in Mordant",
  kind: "only a fact, an episode or an intent goes in a memory file",
  about_people: "it is about a person",
  secret: "it holds something shaped like a key, token or password",
  email: "it holds an email address",
  sources: "it follows the permissions of a document, which the repository cannot",
  classification: "it is labelled confidential or restricted",
  writer: "its writer's name is an email address: set a display name first",
};
export const refusalWords = (r: PublishRefusal) => REFUSAL_WORDS[r];

/** Why a memory may not leave Mordant as a file, or null when it may. */
export function whyNotPublish(m: PublishCandidate): PublishRefusal | null {
  if (m.kind === "trait" || m.kind === "adaptation" || m.kind === "narrative") return "self";
  if (!(WORLD_KINDS as readonly MemoryKind[]).includes(m.kind)) return "kind";
  if (m.subject_ids.length) return "about_people";
  if (looksLikeSecret(m.content)) return "secret";
  if (looksLikeEmail(m.content)) return "email";
  if (m.source_refs.length) return "sources";
  if (m.classification === "confidential" || m.classification === "restricted") return "classification";
  if (looksLikeEmail(m.writer)) return "writer";
  return null;
}

/** What `mordant project read` sends: the folder's memory files, by name. */
export const ReadFilesInput = z.object({
  files: z.array(z.object({ name: z.string().min(1).max(200), text: z.string().max(40_000) }).strict()).max(10_000),
}).strict();
export type ReadFilesInput = z.input<typeof ReadFilesInput>;

/** What `mordant project publish` sends: the ids of the files already in the folder. */
export const PublishFilesInput = z.object({ have: z.array(Uuid).max(100_000).default([]) }).strict();
export type PublishFilesInput = z.input<typeof PublishFilesInput>;
