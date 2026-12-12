import type { Ctx } from "../../src/context.js";
import type { Caller } from "../../src/domain.js";
import type { Person } from "../../src/services/accounts.js";
import { fillers, type Seed, type Task, type Who, type Where } from "./tasks.js";
import { keepInMind } from "../../src/review/pin.js";
import { promote } from "../../src/revise/approve.js";
import { remember } from "../../src/encode/remember.js";

/** Every agent has this one trait, written where the event comes. It is what `self` reads. */
export const AGENT_TRAIT = "I write short, plain replies and say so when I do not know.";

let accounts = 0;

/** One small world: an owner, a customer and a partner; three channels; and an agent that works for the owner. */
export type World = {
  ctx: Ctx;
  owner: Person;
  ids: Record<Who, string>;
  channels: Record<Where, string>;
  /** The agent: an agent with a grant for the owner. The same caller serves both arms. */
  agent: Caller;
  /** What each seed said and where it was written, by label. Content is the exact text a model must be shown. */
  seeds: Map<string, { id: string; text: string }>;
  /**
   * The same memories as a harness with a MEMORY.md would hold them: one entry for each memory written, in the order
   * written, with the channel it was written in. Mordant is not asked for it. See `renderMemoryFile`.
   */
  file: FileEntry[];
};

/** One memory as a line or short block of a MEMORY.md, and the channel it was written in. */
export type FileEntry = { where: Where; text: string };

/**
 * A memory as an agent appends it to a Markdown file: one bullet, with a due date on a promise, and a skill as its name
 * and description followed by its steps. The file keeps no author, audience or approval, since a file has none.
 */
export function fileEntryOf(s: Pick<Seed, "kind" | "content" | "where" | "due_in_days" | "skill">, now = Date.now()): FileEntry {
  const due = s.due_in_days === undefined ? "" : ` (due ${new Date(now + s.due_in_days * 86_400_000).toISOString().slice(0, 10)})`;
  const text = s.skill ? `- Skill ${s.skill.name}: ${s.content}\n${s.skill.instructions}` : `- ${s.content}${due}`;
  return { where: s.where, text };
}

/** The whole file, as the harness places it in the prompt every turn. */
export const renderMemoryFile = (entries: readonly FileEntry[]) => ["# Memory", "", ...entries.map((e) => e.text)].join("\n");

/** Builds a fresh account for one run, so runs never share state. */
export async function buildWorld(ctx: Ctx, tag: string): Promise<World> {
  const { accounts: acc } = ctx;
  const { person: owner, channelId } = await acc.createTenantForTest(`priming-${tag}-${accounts++}`);
  const customer = await acc.createPrincipal(owner, { kind: "person", displayName: "Customer" });
  const partner = await acc.createPrincipal(owner, { kind: "person", displayName: "Partner" });
  const channels: Record<Where, string> = {
    private: channelId,
    with_customer: await acc.createChannel(owner, { name: "Owner and customer", kind: "direct", memberIds: [customer] }),
    team: await acc.createChannel(owner, { name: "Owner and partner", kind: "group", memberIds: [partner] }),
  };
  const agentId = await acc.createPrincipal(owner, { kind: "agent", displayName: "Agent" });
  const grant = await acc.issueGrant(owner, {
    agentId, details: { actions: ["recall", "remember"], max_classification: "confidential" },
  });
  const agent = (await acc.callerForAgentToken(grant.token))!;
  return { ctx, owner, ids: { owner: owner.id, customer, partner }, channels, agent, seeds: new Map(), file: [] };
}

const defaultAuthor = (s: Seed) => (s.kind === "fact" || s.kind === "intent" ? "owner" : "agent");

/**
 * Writes one seed the way a person or the agent would, and approves what waits for approval. The same memory is appended
 * to the world's file, in the same order.
 */
export async function write(w: World, s: Seed) {
  const by = s.by ?? defaultAuthor(s);
  const caller = by === "agent" ? w.agent : w.ctx.accounts.callerForPerson(w.owner, w.channels[s.where]);
  const made = await remember(w.ctx, caller, {
    channel_id: w.channels[s.where],
    kind: s.kind,
    content: s.content,
    source_type: s.source ?? "user_stated",
    subject_ids: s.about ? [w.ids[s.about]] : [],
    ...(s.due_in_days === undefined ? {} : { valid_to: new Date(Date.now() + s.due_in_days * 86_400_000).toISOString() }),
    ...(s.skill ? { skill: s.skill } : {}),
  });
  // A self, a skill the agent wrote and anything from a web page or another agent waits for the owner.
  if (made.status === "candidate") await promote(w.ctx, w.owner.tenantId, w.owner.id, made.id);
  if (s.kept) await keepInMind(w.ctx, { id: w.owner.id, tenantId: w.owner.tenantId }, made.id, true);
  if (s.age_days) await w.ctx.db.query("update memory_record set recorded_at = now() - make_interval(days => $2) where id = $1", [made.id, s.age_days]);
  w.file.push(fileEntryOf(s));
  return made.id;
}

/** Writes seeds, in order. Each is kept by label so a run can find its text. */
export async function writeSeeds(w: World, seeds: Seed[]) {
  for (const s of seeds) w.seeds.set(s.label, { id: await write(w, s), text: s.skill?.instructions ?? s.content });
}

/** Writes the agent's trait and the generated fillers, in the channel the first event comes in. */
export async function writeBackground(w: World, task: Task, offset: number) {
  const where = task.event.where;
  await write(w, { label: "agent_trait", kind: "trait", content: AGENT_TRAIT, where });
  for (const f of fillers(task.distractors ?? 0, offset)) {
    await write(w, { label: "filler", kind: f.kind, content: f.content, where, age_days: f.age_days });
  }
}

/** Adds a person to the team channel. Memories already written keep the audience they had. */
export async function join(w: World, who: Who) {
  await w.ctx.accounts.setChannelMembers(w.owner, w.channels.team, [...new Set([w.owner.id, w.ids.partner, w.ids[who]])]);
}

/** How many memories a task puts in its world: seeds, the agent's trait and the fillers. */
export const memoriesIn = (t: Task) => t.seeds.length + (t.then?.seeds?.length ?? 0) + 1 + (t.distractors ?? 0);
