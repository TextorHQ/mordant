import type { Ctx } from "../../src/context.js";
import type { Caller } from "../../src/domain.js";
import { buildWorld } from "../prime/world.js";
import type { Arm, ArmRun, Context } from "./arms.js";
import type { Item, Timeline } from "./gen.js";
import { forget } from "../../src/revise/forget.js";
import { pin } from "../../src/review/pin.js";
import { approve } from "../../src/revise/approve.js";
import { prime } from "../../src/prime/prime.js";
import { remember } from "../../src/encode/remember.js";
import { recall as recallMemories } from "../../src/recall/recall.js";

const DAY_S = 86_400;
const tokensOf = (chars: number) => Math.ceil(chars / 4);

/** `base`: told which memory replaces which, and the rules kept in mind. `blind`: not told what replaces what. `nopin`: the rules are not kept in mind. `nonote`: a replacement is written without the change note M5 keeps. */
export type Variant = "base" | "blind" | "nopin" | "nonote";
export type MordantRuns = { prime: ArmRun; full: ArmRun };
const NAMES: Record<Variant, { prime: Arm; full: Arm }> = {
  base: { prime: "mordant_prime", full: "mordant" },
  blind: { prime: "mordant_prime_blind", full: "mordant_blind" },
  nopin: { prime: "mordant_prime_nopin", full: "mordant_nopin" },
  nonote: { prime: "mordant_prime_nonote", full: "mordant_nonote" },
};

/**
 * Plays the timeline against the real services in process: every memory is written through `remember` (a replacement
 * names the memory it supersedes), and at each checkpoint the memories get the ages and due dates the timeline gave them,
 * so the recent layer and the promises due soon read the right clock. Each probe is a `prime` for the event, then a
 * `recall` with the event as the query, which is what a diligent agent does with the priming (the `memory_first` arm of
 * the priming eval). `mordant_prime` is the priming alone. Both are served by the code the MCP server calls.
 */
export async function runMordant(ctx: Ctx, tl: Timeline, o: { variant?: Variant } = {}): Promise<MordantRuns> {
  const variant = o.variant ?? "base";
  const w = await buildWorld(ctx, `timeline-${tl.size}-${tl.seed}`);
  const ids: string[] = [];
  const index = new Map<string, number>();
  const both: MordantRuns = {
    full: { arm: NAMES[variant].full, contexts: new Map(), notes: [] },
    prime: { arm: NAMES[variant].prime, contexts: new Map(), notes: [] },
  };
  const probesAt = new Map<number, typeof tl.probes>();
  for (const p of tl.probes) probesAt.set(p.at, [...(probesAt.get(p.at) ?? []), p]);

  const write = async (it: Item) => {
    const channel_id = w.channels[it.where];
    const caller = it.by === "agent" ? w.agent : ctx.accounts.callerForPerson(w.owner, channel_id);
    const made = await remember(ctx, caller, {
      channel_id, kind: it.kind, content: it.text, source_type: "user_stated",
      // A lesson that states a memory again (`restates`) is written as a memory of its own: Mordant has no way yet to strengthen the one it restates (M1).
      ...(it.supersedes === undefined || variant === "blind" ? {} : { supersedes: ids[it.supersedes]! }),
      // Half of the replacements say why (by the memory's place, so every variant writes the same ones). The reason is built from the memory alone.
      ...(it.supersedes === undefined || variant === "blind" || it.index % 2 !== 0 ? {} : { because: `${it.said?.who ?? it.by} said so on day ${it.cal}` }),
      ...(it.due_cal === undefined ? {} : { valid_to: new Date(Date.now() + (it.due_cal - it.cal) * DAY_S * 1000).toISOString() }),
      ...(it.skill ? { skill: it.skill } : {}),
    });
    // A skill the agent wrote waits for the owner.
    if (made.status === "proposed") await approve(ctx, w.owner.tenantId, w.owner.id, made.id);
    // Eval-only. The change note is built at read time from the replaced row's `superseded_by`. Mordant before M5 showed no note, so
    // the link is cut. The row stays `superseded`, so recall and the cued layer's choice of memories do not change, and only the note goes.
    if (variant === "nonote" && it.supersedes !== undefined) await ctx.db.query("update memory_record set superseded_by = null where superseded_by = $1", [made.id]);
    if (it.kept && variant !== "nopin") await pin(ctx, { id: w.owner.id, tenantId: w.owner.tenantId }, made.id, true);
    ids.push(made.id);
    index.set(made.id, it.index);
  };

  /**
   * Moves every memory to the age the timeline gave it, as of the checkpoint's calendar day. Order within a day is kept to the second.
   * The move rewrites every row, and PGlite has no autovacuum, so the dead rows are vacuumed away: no store a person keeps
   * rewrites itself like this, and at 50,000 memories the dead rows outgrew the buffer cache and slowed every read after.
   */
  const setClock = async (at: number, calNow: number) => {
    const written = tl.items.slice(0, at);
    await ctx.db.query(
      `update memory_record m set recorded_at = now() - make_interval(secs => a.age),
         valid_to = case when a.due is null then m.valid_to else now() + make_interval(secs => a.due) end
       from unnest($1::uuid[], $2::float8[], $3::float8[]) as a(id, age, due) where m.id = a.id`,
      [ids.slice(0, at), written.map((i) => (calNow - i.cal) * DAY_S + (at - i.index)), written.map((i) => (i.due_cal === undefined ? null : (i.due_cal - calNow) * DAY_S))],
    );
    await ctx.db.exec("vacuum memory_record");
  };

  const closing = new Map<number, number[]>();
  for (const c of tl.closures) closing.set(c.at, [...(closing.get(c.at) ?? []), c.item]);

  for (const it of tl.items) {
    // A promise that is done is forgotten, as a person asks the agent to.
    for (const done of closing.get(it.index) ?? []) {
      const channel_id = w.channels[tl.items[done]!.where];
      await forget(ctx, ctx.accounts.callerForPerson(w.owner, channel_id), { id: ids[done]!, channel_id });
    }
    await write(it);
    const here = probesAt.get(it.index + 1);
    if (!here) continue;
    await setClock(it.index + 1, here[0]!.cal);
    // Every memory written so far gets its vector before the probes, as a server's pass gives it one soon after the write.
    await ctx.embedding.drain();
    for (const p of here) {
      const channel_id = w.channels[p.event.where];
      const caller: Caller = { ...w.agent, defaultChannel: channel_id };
      const priming = await prime(ctx, caller, { channel_id, event: { text: p.event.text, kind: p.event.kind, subject_ids: [w.ids[p.event.from]] } });
      const recall = await recallMemories(ctx, caller, { channel_id, query: p.event.text, limit: 10 });
      const standing = priming.standing.unchanged ? "" : priming.standing.text;
      const primed = [...(priming.standing.unchanged ? [] : priming.standing.items), ...priming.cued.items, ...priming.recent.items];
      // A change note that starts with `was "` states the memory the item replaced. "replaces an earlier memory" states nothing.
      const replaced = (i: { id: string; change?: string }) => (i.change?.startsWith('was "') ? [tl.items[index.get(i.id)!]!.supersedes!] : []);
      const primeParts = primed.map((i) => ({ id: i.why === "skill" ? -1 : index.get(i.id)!, tokens: i.tokens, ...(replaced(i).length ? { noted: replaced(i)[0]! } : {}) }));
      // A skill listed in the standing layer is a name and a description. Its steps are there only when the event cued it.
      const held = (items: { id: string; why: string }[]) => new Set(items.filter((i) => i.why !== "skill").map((i) => index.get(i.id)!));
      const primeIds = held(primed);
      // The cued layer says what a replacement replaced. That memory is in context as what was, and is not held as a current or stale one.
      const noted = new Set(priming.cued.items.flatMap(replaced));
      const text = [standing, priming.cued.text, priming.recent.text].filter(Boolean).join("\n\n");
      const recalled = JSON.stringify(recall, null, 2);
      const rank = recall.items.findIndex((i) => p.needed.includes(index.get(i.id)!));
      const cuedEmpty = priming.cued.items.length === 0;
      both.prime.contexts.set(p.id, { ids: primeIds, noted, tokens: tokensOf(text.length), cued_empty: cuedEmpty, parts: primeParts, text });
      const fullText = `${text}\n\nrecall(${JSON.stringify(p.event.text)}):\n${recalled}`;
      both.full.contexts.set(p.id, {
        ids: new Set([...primeIds, ...recall.items.map((i) => index.get(i.id)!)]), noted,
        tokens: tokensOf(fullText.length), cued_empty: cuedEmpty && recall.items.length === 0, rank: rank < 0 ? null : rank + 1,
        parts: [...primeParts, ...recall.items.map((i) => ({ id: index.get(i.id)!, tokens: tokensOf(JSON.stringify(i, null, 2).length) }))],
        text: fullText,
      });
    }
  }
  return both;
}
