import { admitted, type Admitted, type Select } from "../access/admitted.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import { POLICY_VERSION, writeDecision } from "../access/decisions.js";
import type { Ctx } from "../context.js";
import { BadRequest, NotFound, SELF_KINDS, SKILL_KINDS, WORLD_KINDS, type Caller } from "../domain.js";
import { KIND_RULES, type MemoryKind } from "../domain/kinds.js";
import { associationsOf, authorsOf, skillsOf } from "../recall/expand.js";
import { canonicalJson, sha256 } from "../services/crypto.js";
import { Priming, PrimeInput, type PrimingItem } from "./contracts.js";
import { fillBudget, itemOf, primingRefs, renderPrimingLayer, type Candidate } from "./render.js";

/** Most rows one selection reads. A layer's budget is far smaller, so it never binds before the budget does. */
const PRIMING_FETCH = 200;
/** How much of the event's text searches for the cued layer: as much as a recall query holds. */
const PRIMING_SEARCH = 1_000;

const DAY = 86_400_000;
/** A kind that keeps one current version stands once, by its newest. */
const currentOf = (items: Admitted[]) => items.filter((i, at) => KIND_RULES[i.kind as MemoryKind].current.by === "explicit" || items.findIndex((o) => o.kind === i.kind) === at);
const standingRank = (kind: string) => KIND_RULES[kind as MemoryKind]?.standing ?? -1;
const byTime = (a: Admitted, b: Admitted) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime() || (a.id < b.id ? -1 : 1);
/** The cued layer's reasons, in order. The first of each comes before the rest of any, so no one reason fills the layer. */
const CUED_ORDER: PrimingItem["why"][][] = [["matches_event"], ["skill_instructions"], ["about_these_people", "open_promise"], ["associated"]];

/** The first of each list, then the second of each, and so on. */
function takeTurns<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

/**
 * What an agent reads before a model turn, in three layers, for everyone who reads this channel:
 * standing (who it is, what it can do, what the person keeps in mind), cued (what the event brings to mind)
 * and recent (its latest episodes and what falls due soon). Every selection is a filter inside admitted(),
 * so a priming holds only what every reader of the channel may already see. Cutting to a budget comes after.
 */
export async function prime(ctx: Pick<Ctx, "db" | "embedding">, caller: Caller, raw: PrimeInput): Promise<Priming> {
  requireAction(caller, "recall");
  if (!caller.agent) throw new BadRequest("only an agent has a priming to read");
  const agentId = caller.agent;
  const input = PrimeInput.parse(raw);
  const now = Date.now();
  // Recall caps a query at 1,000 characters. A longer any-word search matches most of the store and flattens the ranking.
  const search = input.event.text.slice(0, PRIMING_SEARCH);
  // The model runs before the transaction opens, so a transaction never waits for it.
  const meaning = (await ctx.embedding.forQuery(search)) ?? undefined;
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const subjectIds = [...new Set(input.event.subject_ids)];
    if (subjectIds.length) {
      const found = await q.query("select id from principal where tenant_id = $1 and kind <> 'role' and id = any($2::uuid[])", [caller.tenant, subjectIds]);
      if (found.length !== subjectIds.length) throw new NotFound();
    }
    const read = (opts: Select) => admitted(q, reader, opts);
    const cand = (memory: Admitted, why: PrimingItem["why"], content = memory.content, kind = memory.kind): Candidate => ({ memory, why, kind, content });
    const refs = new Map<string, string>();
    /** Gives each id not yet named its ref, unique among `among` as well. A ref once given stays. */
    const name = (ids: string[], among: string[]) => {
      for (const [id, ref] of primingRefs(ids, [...ids, ...among])) if (!refs.has(id)) refs.set(id, ref);
    };
    const itemsOf = async (cs: Candidate[]) => {
      const authors = await authorsOf(q, reader, cs.map((c) => c.memory.id));
      return cs.map((c) => itemOf(c, refs.get(c.memory.id)!, now, authors.get(c.memory.id)));
    };

    // Standing: the same for every event, so a harness can cache it. Nothing here depends on the event text.
    const self = await read({ query: "", kinds: SELF_KINDS, limit: 100, agentId });
    const skillMemories = await read({ query: "", kinds: SKILL_KINDS, limit: PRIMING_FETCH });
    const skills = await skillsOf(q, caller.tenant, skillMemories);
    const kept = await read({ query: "", kinds: ["fact"], pinned: true, limit: PRIMING_FETCH });
    const standingCandidates = [
      ...currentOf(self).map((i) => cand(i, i.kind as PrimingItem["why"])),
      ...skills.map((k) => { const m = skillMemories.find((i) => i.id === k.id)!; return cand(m, "skill", `${k.name}: ${k.description}`); }),
      ...kept.map((i) => cand(i, "pinned")),
    ].sort((a, b) => standingRank(a.kind) - standingRank(b.kind) || byTime(a.memory, b.memory));
    name(standingCandidates.map((c) => c.memory.id), []);
    const standingItems = fillBudget(await itemsOf(standingCandidates), input.budget.standing, true);
    const standingText = renderPrimingLayer("standing", standingItems);
    const standingIds = new Set(standingItems.map((i) => i.id));

    // Cued: what the event brings to mind. The event's own words search; the people it is about, and the
    // memories the best hits are tied to, come with them. Meaning adds what the words did not find, after them.
    // Each comes with what it replaced (M5), so the change is read whenever the new memory is.
    const hits = await read({ query: search, kinds: WORLD_KINDS, matchOnly: true, limit: 30, changes: true });
    const hitIds = new Set(hits.map((h) => h.id));
    // Only a word hit ties in its associations or hands over a skill's steps, so meaning alone never brings either.
    const near = meaning && hits.length < 30
      ? (await read({ query: search, kinds: WORLD_KINDS, matchOnly: true, limit: 30, changes: true, meaning })).filter((m) => !hitIds.has(m.id))
      : [];
    const about = subjectIds.length ? await read({ query: "", kinds: WORLD_KINDS, subjectIds, limit: 30, changes: true }) : [];
    const pairs = await associationsOf(q, caller.tenant, hits.slice(0, 5).map((h) => h.id));
    const others = [...new Set(pairs.map((p) => p.other_id))];
    const tied = others.length ? await read({ query: "", kinds: WORLD_KINDS, ids: others, limit: others.length, changes: true }) : [];
    const [best] = await read({ query: search, kinds: SKILL_KINDS, matchOnly: true, limit: 1, changes: true });
    const [file] = best ? await skillsOf(q, caller.tenant, [best]) : [];
    const cued = new Map<string, Candidate>();
    const add = (c: Candidate) => { if (!cued.has(c.memory.id) && !standingIds.has(c.memory.id)) cued.set(c.memory.id, c); };
    for (const m of hits) add(cand(m, "matches_event"));
    for (const m of about) add(cand(m, m.kind === "intent" ? "open_promise" : "about_these_people"));
    for (const m of tied) add(cand(m, "associated"));
    // What only meaning found, a promise included, comes after everything else, nearest first. A promise is an open promise however it was found.
    const nearOnly = new Set(near.filter((m) => !cued.has(m.id)).map((m) => m.id));
    for (const m of near) add(cand(m, m.kind === "intent" ? "open_promise" : "similar_meaning"));
    // The skill's instructions may stand beside its name in the standing layer.
    if (best && file) cued.set(best.id, cand(best, "skill_instructions", file.file));
    const ranked = [...cued.values()].sort((a, b) => b.memory.score - a.memory.score || byTime(b.memory, a.memory));
    const byReason = CUED_ORDER.map((whys) => ranked.filter((c) => whys.includes(c.why) && !nearOnly.has(c.memory.id)));
    const cuedCandidates = [
      ...byReason.flatMap((l) => l.slice(0, 1)), ...byReason.flatMap((l) => l.slice(1)), ...ranked.filter((c) => nearOnly.has(c.memory.id)),
    ];
    name(cuedCandidates.map((c) => c.memory.id), standingCandidates.map((c) => c.memory.id));
    const cuedItems = fillBudget(await itemsOf(cuedCandidates), input.budget.cued, false);
    const cuedIds = new Set(cuedItems.map((i) => i.id));

    // Recent: this agent's latest episodes, and promises that fall due soon.
    const episodes = await read({ query: "", kinds: ["episode"], agentId, recordedAfter: new Date(now - 14 * DAY), limit: PRIMING_FETCH });
    const due = await read({ query: "", kinds: ["intent"], dueBefore: new Date(now + 7 * DAY), limit: PRIMING_FETCH });
    // The newest of each day, newest day first, then the second newest of each, so work of the days before still shows.
    const daysAgo = (m: Admitted) => Math.floor((now - new Date(m.recorded_at).getTime()) / DAY);
    const newest = [...new Map([...episodes, ...due].map((m) => [m.id, m])).values()]
      .filter((m) => !standingIds.has(m.id) && !cuedIds.has(m.id))
      .sort((a, b) => byTime(b, a));
    const days = [...new Set(newest.map(daysAgo))];
    const recentCandidates = takeTurns(days.map((d) => newest.filter((m) => daysAgo(m) === d))).map((m) => cand(m, "recent"));
    name(recentCandidates.map((c) => c.memory.id), [...standingCandidates, ...cuedCandidates, ...recentCandidates].map((c) => c.memory.id));
    const recentItems = fillBudget(await itemsOf(recentCandidates), input.budget.recent, false);

    const text = { standing: standingText, cued: renderPrimingLayer("cued", cuedItems), recent: renderPrimingLayer("recent", recentItems) };
    const contextHash = sha256(canonicalJson(text));
    // A memory whose text a change quotes was handed over too, so the log names it.
    const quoted = cuedCandidates.flatMap((c) => (cuedIds.has(c.memory.id) && c.memory.change?.was ? [c.memory.change.was.id] : []));
    const ids = [...new Set([...standingItems, ...cuedItems, ...recentItems].map((i) => i.id).concat(quoted))];
    // The event's words are not kept: they are a search, and the person may not have meant them to last.
    const decisionId = await writeDecision(q, reader, `(prime ${input.event.kind})`, ids, contextHash);
    const hash = sha256(standingText);
    return {
      standing: input.standing_hash === hash ? { hash, unchanged: true } : { hash, unchanged: false, text: standingText, items: standingItems },
      cued: { text: text.cued, items: cuedItems },
      recent: { text: text.recent, items: recentItems },
      left_out: { standing: standingCandidates.length - standingItems.length, cued: cuedCandidates.length - cuedItems.length, recent: recentCandidates.length - recentItems.length },
      token_estimate: "characters / 4, rounded up",
      decision_id: decisionId, context_hash: contextHash, policy_version: POLICY_VERSION,
    };
  });
}
