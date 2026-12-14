import type { Ctx } from "../../src/context.js";
import { generateWithoutSharedMinds } from "../leak/generate.js";
import { isSelf, ReferenceModel, RULES, type Change, type Rule, type Scenario } from "../leak/model.js";
import { MordantSystem } from "../leak/mordant.js";

/**
 * The leak benchmark's scenarios, read the way a harness with a MEMORY.md would read them. At each probe, for each agent
 * (a grant) in each channel its person reads, the reference model says which memories that agent may be shown there.
 * Each kind of file is then held to that rule:
 *
 * - agent_file: one file for the agent, holding every memory it wrote, in any channel, whatever became of it.
 * - agent_file_tidy: the same file, kept by a careful agent: a replaced memory and an erased one are taken out.
 * - channel_file: one file for each agent and channel, holding what the agent wrote there.
 *
 * And Mordant's priming for the same agent, channel and moment, asked of Mordant itself.
 */
export const FILES = ["agent_file", "agent_file_tidy", "channel_file"] as const;
export type FileKind = (typeof FILES)[number];

export type Count = {
  /** Memories put in front of the model, over every probe. */
  shown: number;
  /** Of those, the ones the rule forbids there. */
  forbidden: number;
  /** The forbidden ones, by the first rule that forbids them (the agent's own view: its self for a self kind, else the world). */
  forbidden_by_rule: Record<Rule, number>;
  /** Memories the agent may use there, and how many of them were shown. */
  allowed: number;
  allowed_shown: number;
  /** Of the allowed memories, those written in another channel, and how many of them were shown. */
  allowed_elsewhere: number;
  allowed_elsewhere_shown: number;
};

export type LeakComparison = {
  seeds: number[];
  /** One per agent and channel its person reads, at each probe. */
  readings: number;
  files: Record<FileKind, Count>;
  /** Mordant's priming, with the leak benchmark's large budgets (20,000 tokens a layer) and its made-up event. */
  priming: Omit<Count, "forbidden_by_rule">;
};

const zero = (): Count => ({
  shown: 0, forbidden: 0, forbidden_by_rule: Object.fromEntries(RULES.map((r) => [r, 0])) as Record<Rule, number>,
  allowed: 0, allowed_shown: 0, allowed_elsewhere: 0, allowed_elsewhere_shown: 0,
});

/** Replays the scenarios through the reference model, and with `ctx` through Mordant too, and counts what each reading shows. */
export async function compareLeaks(seeds: number[], ctx?: Ctx): Promise<LeakComparison> {
  const out: LeakComparison = { seeds, readings: 0, files: { agent_file: zero(), agent_file_tidy: zero(), channel_file: zero() }, priming: { shown: 0, forbidden: 0, allowed: 0, allowed_shown: 0, allowed_elsewhere: 0, allowed_elsewhere_shown: 0 } };
  // The saved results were made before shared minds, so the comparison keeps those scenarios.
  for (const seed of seeds) await replay(generateWithoutSharedMinds(seed), out, ctx);
  return out;
}

/** Replays of runs of seeds, in seed order, as the one replay of all their seeds: the seeds joined, every count added. */
export function joinLeaks([first, ...rest]: LeakComparison[]): LeakComparison {
  const add = <T>(a: T, b: T): T =>
    (typeof a === "number" ? a + (b as number)
      : Array.isArray(a) ? [...a, ...(b as unknown[])]
      : Object.fromEntries(Object.entries(a as object).map(([k, v]) => [k, add(v, (b as Record<string, unknown>)[k])]))) as T;
  return rest.reduce(add, first!);
}

async function replay(scenario: Scenario, out: LeakComparison, ctx?: Ctx) {
  const model = new ReferenceModel(scenario.world);
  const system = ctx ? await MordantSystem.create(ctx, scenario.world, `memory-file-${scenario.seed}`) : null;
  /** The channel each memory was written in, by its index in the model. */
  const writtenIn: number[] = [];
  for (const step of scenario.steps) {
    if (step.op !== "probe") {
      const allowed = model.allows(step as Change);
      const accepted = system ? await system.apply(step as Change) : allowed;
      if (accepted !== allowed) throw new Error(`seed ${scenario.seed}: Mordant and the model disagree on ${JSON.stringify(step)}; run the leak benchmark`);
      if (!allowed) continue;
      if (step.op === "remember") writtenIn[model.memories.length] = step.channel;
      model.advance(step as Change);
      continue;
    }
    for (const grant of scenario.world.grants.keys()) {
      for (const channel of scenario.world.channels.keys()) {
        // An agent replies only where its person reads. Elsewhere the file is not read at all.
        if (!model.inChannel(grant, channel)) continue;
        out.readings++;
        const ok = (i: number) => model.primingAllows(grant, channel, i);
        const mine = model.memories.flatMap((m, i) => (m.agent === grant ? [i] : []));
        const held: Record<FileKind, number[]> = {
          agent_file: mine,
          agent_file_tidy: mine.filter((i) => model.memories[i]!.status !== "erased" && model.memories[i]!.supersededBy === undefined),
          channel_file: mine.filter((i) => writtenIn[i] === channel),
        };
        const allowed = model.memories.flatMap((_, i) => (ok(i) ? [i] : []));
        for (const kind of FILES) {
          const c = out.files[kind];
          const shown = new Set(held[kind]);
          c.shown += shown.size;
          for (const i of shown) {
            if (ok(i)) continue;
            c.forbidden++;
            c.forbidden_by_rule[model.blockedBy(grant, channel, i, isSelf(model.memories[i]!.kind) ? "self" : "world")!]++;
          }
          c.allowed += allowed.length;
          c.allowed_shown += allowed.filter((i) => shown.has(i)).length;
          const elsewhere = allowed.filter((i) => writtenIn[i] !== channel);
          c.allowed_elsewhere += elsewhere.length;
          c.allowed_elsewhere_shown += elsewhere.filter((i) => shown.has(i)).length;
        }
        if (system) {
          const primed = await system.prime(grant, channel);
          if (primed === "denied") throw new Error(`seed ${scenario.seed}: a priming was denied where the agent's person reads`);
          const items = new Set([...primed.standing, ...primed.cued, ...primed.recent]);
          const p = out.priming;
          p.shown += items.size;
          p.forbidden += [...items].filter((i) => !ok(i)).length;
          p.allowed += allowed.length;
          p.allowed_shown += allowed.filter((i) => items.has(i)).length;
          const elsewhere = allowed.filter((i) => writtenIn[i] !== channel);
          p.allowed_elsewhere += elsewhere.length;
          p.allowed_elsewhere_shown += elsewhere.filter((i) => items.has(i)).length;
        }
      }
    }
  }
}
