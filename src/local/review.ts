import { createInterface } from "node:readline/promises";
import { ApiError, type OwnerApi } from "./client.js";

type Memory = {
  id: string; kind: string; status: string; content: string; skill_name: string | null; pinned_at: string | null;
  recorded_at: string; agent_id: string | null; writer_id: string; audience_kind: string; audience_member_ids: string[] | null;
  returned_on: string[]; superseded_by: string | null;
};
type Story = {
  memory: Memory;
  change: { was: { id: string; content: string } | null; because: string | null } | null;
  traces: unknown[];
  versions: Memory[];
  events: { seq: string; at: string; actor_id: string | null; op: string; detail: { reason?: string | null } | null }[];
  shared_with: { agent_id: string; shared_at: string }[];
};
type Principal = { id: string; display_name: string };

/** What the review commands need from the terminal, so a test can stand in for it. */
export type Io = { say: (line: string) => void; isTTY: boolean; ask: (question: string) => Promise<string> };

export const terminal = (): Io => ({
  say: (line) => console.log(line),
  isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  ask: async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE = "proposed,active,superseded";
const ERASED_TOO = `${LIVE},erased`;
const LIST_LIMIT = 500;
const short = (id: string) => id.slice(0, 8);

/** Missing and forbidden read alike, as the server answers them. */
async function seen<T>(ref: string, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 403)) throw new Error(`Not found: ${ref}`);
    throw err;
  }
}

/** The id a person typed: a whole id, or the start of one that only one memory they may see has. */
async function resolve(api: OwnerApi, ref: string | undefined, opts: { erased?: boolean } = {}): Promise<string> {
  if (!ref) throw new Error("Name the memory, as in `mordant show 1a2b3c4d`. `mordant review` lists them.");
  if (UUID.test(ref)) return ref;
  if (!/^[0-9a-f]{4,}$/i.test(ref)) throw new Error(`Not found: ${ref}`);
  // The server matches the start of the id among every memory the person may see, so a clash is never missed.
  const hits = await api.get<Memory[]>(`/v1/review?limit=500&statuses=${opts.erased ? ERASED_TOO : LIVE}&query=${encodeURIComponent(`id:${ref}`)}`);
  if (hits.length > 1) throw new Error(`${ref} starts ${hits.length} memories. Type more of the id.`);
  if (!hits[0]) throw new Error(`Not found: ${ref}`);
  return hits[0].id;
}

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  for (const [unit, size] of [["d", 86400], ["h", 3600], ["m", 60]] as const) if (s >= size) return `${Math.floor(s / size)}${unit} ago`;
  return "just now";
}

const gist = (m: Memory, width = 60) => {
  const first = m.content.split("\n").find((l) => l.trim() && !l.startsWith("---")) ?? "";
  const line = `${m.skill_name ? `${m.skill_name}: ` : ""}${first}`.replace(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width - 1)}…` : line;
};

async function names(api: OwnerApi): Promise<(id: string | null) => string> {
  const all = new Map((await api.get<Principal[]>("/v1/principals")).map((p) => [p.id, p.display_name]));
  return (id) => (id ? (all.get(id) ?? short(id)) : "you");
}

/** How many memories the person may see in these states, from the server's own count. */
async function count(api: OwnerApi, statuses: string[]): Promise<number> {
  const rows = await api.get<{ status: string; n: number }[]>("/v1/review/summary");
  return rows.filter((r) => statuses.includes(r.status)).reduce((sum, r) => sum + r.n, 0);
}

/** What is waiting for the person: the proposals agents made. With `all`, every memory they may see that is not erased, so a fact can be found to pin. */
export async function list(api: OwnerApi, io: Io, opts: { all?: boolean } = {}, now = Date.now()) {
  const statuses = opts.all ? LIVE : "proposed";
  const shown = await api.get<Memory[]>(`/v1/review?statuses=${statuses}&limit=${LIST_LIMIT}`);
  if (!shown.length) return io.say(opts.all ? "Nothing is remembered yet." : "Nothing is waiting for review.");
  const who = await names(api);
  const total = shown.length < LIST_LIMIT ? shown.length : await count(api, statuses.split(","));
  const noun = opts.all ? "memories" : "waiting for review";
  const head = total > shown.length ? `Showing the newest ${shown.length} of ${total} ${noun}.` : `${total} ${noun}.`;
  io.say(`${head}${opts.all ? "" : " \`mordant show <id>\` reads one, \`mordant approve <id>\` or \`mordant reject <id>\` decides it."}\n`);
  const widths = opts.all ? [8, 10, 10, 14, 10, 8] : [8, 10, 14, 10, 8];
  // Everything waiting is proposed, so the state is only worth a column when other states are listed too.
  const row = (c: string[]) => `  ${c.map((cell, i) => (i < widths.length ? cell.padEnd(widths[i]!) : cell)).join("  ")}`;
  const cells = (m: Memory) => [short(m.id), m.kind, ...(opts.all ? [m.status] : []), who(m.agent_id), m.audience_kind, ago(m.recorded_at, now), gist(m)];
  io.say(row(["ID", "KIND", ...(opts.all ? ["STATUS"] : []), "AGENT", "AUDIENCE", "AGE", "GIST"]));
  for (const m of shown) io.say(row(cells(m)));
}

/** One memory's page: what it says, where it stands and what happened to it. */
export async function show(api: OwnerApi, io: Io, ref: string | undefined) {
  const id = await resolve(api, ref, { erased: true });
  const page = await seen(ref!, api.get<Story>(`/v1/review/${id}?erased=true`));
  const who = await names(api);
  const { memory: m } = page;
  io.say(`${m.kind} ${m.id}${m.skill_name ? ` (${m.skill_name})` : ""}`);
  io.say(`Status:   ${m.status}${m.pinned_at ? ", pinned" : ""}${m.superseded_by ? `, replaced by ${short(m.superseded_by)}` : ""}`);
  io.say(`Written:  by ${who(m.agent_id ?? m.writer_id)}, ${ago(m.recorded_at)}`);
  io.say(`Audience: ${m.audience_kind}${m.audience_member_ids?.length ? ` (${m.audience_member_ids.map(who).join(", ")})` : ""}`);
  if (page.shared_with.length) io.say(`Shared with: ${page.shared_with.map((s) => who(s.agent_id)).join(", ")}`);
  if (m.returned_on.length) io.say(`Handed to an agent on ${m.returned_on.length} days, last ${m.returned_on.at(-1)}`);
  io.say("");
  io.say(m.status === "erased" ? "This memory was erased. Its content is gone, and the ledger keeps what happened." : m.content);
  if (page.change) {
    const { was, because } = page.change;
    io.say(`\nReplaced: ${was === null ? "an earlier memory" : `${short(was.id)} "${was.content}"`}${because === null ? "" : `\nBecause:  ${because}`}`);
  }
  if (page.versions.length > 1) io.say(`\nVersions: ${page.versions.map((v) => `${short(v.id)} ${v.status}`).join(" -> ")}`);
  io.say("\nLedger:");
  for (const e of page.events) io.say(`  ${e.at.slice(0, 19).replace("T", " ")}  ${e.op}${e.detail?.reason ? `  (${e.detail.reason})` : ""}`);
}

export async function approve(api: OwnerApi, io: Io, ref: string | undefined) {
  const id = await resolve(api, ref);
  await seen(ref!, api.send(`/v1/review/${id}/approve`, undefined, "POST"));
  io.say(`Approved ${short(id)}. Agents that may read it now see it.`);
}

export async function reject(api: OwnerApi, io: Io, ref: string | undefined, reason?: string) {
  const id = await resolve(api, ref);
  await seen(ref!, api.send(`/v1/review/${id}/reject${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`, undefined, "POST"));
  io.say(`Rejected ${short(id)}. It is erased. Its page stays: \`mordant show ${id}\`.`);
}

export async function pin(api: OwnerApi, io: Io, ref: string | undefined, on: boolean) {
  const id = await resolve(api, ref);
  await seen(ref!, api.send(`/v1/review/${id}/pin`, undefined, on ? "PUT" : "DELETE"));
  io.say(on ? `Pinned ${short(id)}. It now stands in what agents read before each turn.` : `Unpinned ${short(id)}.`);
}

/** Erasing cannot be undone, so a terminal is asked and anything else must say --yes. */
export async function forget(api: OwnerApi, io: Io, ref: string | undefined, opts: { yes?: boolean; reason?: string }) {
  const id = await resolve(api, ref);
  if (!opts.yes) {
    if (!io.isTTY) throw new Error("Forgetting erases a memory for good. Add --yes to do it without being asked.");
    await seen(ref!, api.get(`/v1/review/${id}`));
    if (!/^y(es)?$/i.test((await io.ask(`Erase ${short(id)} and everything built from it? This cannot be undone. [y/N] `)).trim())) return io.say("Nothing was forgotten.");
  }
  const r = await seen(ref!, api.send<{ forgotten: string[] }>(`/v1/review/${id}${opts.reason ? `?reason=${encodeURIComponent(opts.reason)}` : ""}`, undefined, "DELETE"));
  io.say(`Forgot ${r.forgotten.length} ${r.forgotten.length === 1 ? "memory" : "memories"}, ${short(id)}${r.forgotten.length > 1 ? " and what came from it" : ""}. Its page stays: \`mordant show ${id}\`.`);
}
