import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import type { OwnerApi } from "./client.js";
import { readRecord, writeRecord, type Memory } from "./home.js";

/** One thing said in a session, by the person or by Claude. Tool calls, their results and thinking are left out. */
type Turn = { by: "me" | "claude"; text: string };

/** What a Claude Code session file holds that is worth remembering. */
export type Session = { id: string; file: string; cwd: string | null; branch: string | null; startedAt: string | null; turns: Turn[] };

/**
 * A line of a Claude Code transcript (`projects/<folder>/<session>.jsonl`). The format is Claude Code's own and
 * changes between versions, so only these few fields are read and every other line is passed over.
 */
const Line = z.object({
  type: z.enum(["user", "assistant"]),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  sessionId: z.string().optional(),
  cwd: z.string().optional(),
  gitBranch: z.string().optional(),
  timestamp: z.string().datetime().optional(),
  message: z.object({
    model: z.string().optional(),
    content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }).loose())]),
  }),
});

/** Notes the harness wrote into a turn. They are not something either side said. */
const HARNESS = /<(system-reminder|local-command-stdout|local-command-stderr|command-name|command-message|command-args|task-notification)>[\s\S]*?<\/\1>/g;

function said(line: z.infer<typeof Line>): string {
  const { content } = line.message;
  const text = typeof content === "string" ? content : content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
  return text.replace(HARNESS, "").trim();
}

/** Reads one session file. A line that is not a spoken turn, or that this version does not understand, is skipped. */
export async function readSession(file: string): Promise<Session> {
  const session: Session = { id: basename(file, ".jsonl"), file, cwd: null, branch: null, startedAt: null, turns: [] };
  for await (const raw of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    if (!raw.includes('"message"')) continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    const line = Line.safeParse(json);
    // A sidechain is a subagent's own talk, and a synthetic message is the harness reporting an error.
    if (!line.success || line.data.isSidechain || line.data.isMeta || line.data.message.model === "<synthetic>") continue;
    const text = said(line.data);
    if (!text) continue;
    session.cwd ??= line.data.cwd ?? null;
    session.branch ??= line.data.gitBranch ?? null;
    session.startedAt ??= line.data.timestamp ?? null;
    session.turns.push({ by: line.data.type === "user" ? "me" : "claude", text });
  }
  return session;
}

/** The Claude folders on this machine: the one CLAUDE_CONFIG_DIR names, and the usual two. */
export function claudeDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const usual = [env.CLAUDE_CONFIG_DIR, join(homedir(), ".claude"), join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "claude")];
  return [...new Set(usual.filter((d): d is string => Boolean(d)))].filter((d) => existsSync(join(d, "projects")));
}

/** Every session file under the given places. A place is a Claude folder, its `projects` folder, one project's folder, or one file. */
export function sessionFiles(places: string[]): string[] {
  const found = new Set<string>();
  const walk = (path: string, depth: number) => {
    if (!existsSync(path)) throw new Error(`${path} does not exist.`);
    if (statSync(path).isFile()) return void (path.endsWith(".jsonl") && found.add(path));
    if (depth > 2) return;
    for (const entry of readdirSync(path)) {
      const child = join(path, entry);
      if (statSync(child).isDirectory() ? depth < 2 : entry.endsWith(".jsonl")) walk(child, depth + 1);
    }
  };
  for (const place of places) walk(existsSync(join(place, "projects")) ? join(place, "projects") : place, 0);
  return [...found].sort();
}

const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The most a memory's exact words may take, so the request stays under the server's limit for one memory. */
const WORDS_MOST = 600_000;
const TRACE_MOST = 100_000;

/**
 * The memory a session becomes: an episode. Its gist is what the person asked, in their words, because no model
 * is asked to sum it up. The whole exchange is kept as the exact words. `from` is the first turn not yet brought in.
 */
export function toMemory(session: Session, from: number, channelId: string) {
  const turns = session.turns.slice(from);
  const asks = turns.filter((t) => t.by === "me").map((t) => clip(oneLine(t.text), 300));
  const project = session.cwd ? basename(session.cwd) : "an unknown folder";
  const day = session.startedAt?.slice(0, 10);
  const words = turns.map((t) => `${t.by === "me" ? "Me" : "Claude"}: ${t.text}`).join("\n\n");
  const kept = clip(words, WORDS_MOST);
  const traces = [];
  for (let i = 0; i < kept.length; i += TRACE_MOST) {
    traces.push({ fidelity: "verbatim" as const, origin: "perceived" as const, content: kept.slice(i, i + TRACE_MOST), ...(session.startedAt ? { captured_at: session.startedAt } : {}) });
  }
  return {
    kind: "episode" as const,
    channel_id: channelId,
    source_type: "imported" as const,
    content: clip(
      `${from ? "More of a" : "A"} Claude Code session in ${project}${day ? ` on ${day}` : ""}. What I asked:\n${asks.slice(0, 12).map((a) => `- ${a}`).join("\n")}` +
        (asks.length > 12 ? `\n- and ${asks.length - 12} more` : ""),
      6_000,
    ),
    traces,
    cues: [
      ...(session.cwd ? [{ dimension: "where" as const, value: clip(session.cwd, 200) }] : []),
      ...(day ? [{ dimension: "when" as const, value: day }] : []),
      { dimension: "what" as const, value: clip(session.branch && session.branch !== "HEAD" ? `${project}, branch ${session.branch}` : project, 200) },
      { dimension: "how" as const, value: "Claude Code" },
    ],
    payload: { imported: { from: "claude-code", session: session.id, turns: [from, session.turns.length] } },
  };
}

export type IngestResult = { added: number; grown: number; known: number; empty: number; files: number };

/**
 * Brings Claude Code sessions into a memory, one episode each, in the owner's private channel. It keeps count of
 * the turns taken from each session, so running it again adds only new sessions and what was said since.
 */
export async function ingestClaude(
  api: OwnerApi,
  m: Memory,
  places: string[],
  opts: { dryRun?: boolean; say?: (line: string) => void } = {},
): Promise<IngestResult> {
  const say = opts.say ?? console.log;
  const files = sessionFiles(places);
  const ingested = readRecord(m.home, "ingested") ?? {};
  const taken = { ...(ingested["claude-code"] ?? {}) };
  const result: IngestResult = { added: 0, grown: 0, known: 0, empty: 0, files: files.length };
  for (const [i, file] of files.entries()) {
    const session = await readSession(file);
    const from = taken[session.id] ?? 0;
    const fresh = session.turns.slice(from);
    if (!fresh.some((t) => t.by === "me")) {
      result[from ? "known" : "empty"]++;
      continue;
    }
    if (!opts.dryRun) {
      await api.send("/v1/memories", toMemory(session, from, api.privateChannelId));
      taken[session.id] = session.turns.length;
      // Written after each one, so a run that is cut short picks up where it stopped.
      writeRecord(m.home, "ingested", { ...ingested, "claude-code": taken });
    }
    result[from ? "grown" : "added"]++;
    if ((i + 1) % 50 === 0) say(`  ${i + 1} of ${files.length} files read`);
  }
  return result;
}
