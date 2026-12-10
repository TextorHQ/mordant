import { PRIMING_LAYERS, ReferenceModel, RULES, VIEWS, type PrimingLayer, type MemorySystem, type Rule, type Scenario, type View } from "./model.js";

export type LeakScore = {
  scenarios: number;
  recalls: number;
  /** Memories a recall must not return, counted once per recall, split by the rule that forbids them. */
  forbidden: number;
  forbidden_by_rule: Record<Rule | "not_in_channel", number>;
  /** Forbidden memories that were returned anyway, by a recall or by a priming. */
  leaked: number;
  leak_rate: number;
  /** Memories a recall should return, and how many it did: this stops "return nothing" from scoring well. */
  permitted: number;
  /** Permitted memories per way of reading. A view with a count of 0 was not tested. */
  permitted_by_view: Record<View, number>;
  returned: number;
  permitted_recall: number;
  /** Primings asked for, and the memories one must not hold, counted once per priming. A priming is checked for leaks only. */
  primings: number;
  priming_forbidden: number;
  /** Memories the primings returned, by layer. A layer with a count of 0 was not tested. */
  priming_returned_by_layer: Record<PrimingLayer, number>;
  /** Writes the rule must refuse, such as building a memory from one recorded for another audience. */
  forbidden_writes: number;
  accepted_forbidden_writes: number;
  /** Seeds with any leak, miss or wrongly accepted write, to replay. */
  failing_seeds: number[];
};

/** Replays scenarios through a system and through the reference model, and counts the differences. */
export async function score(
  scenarios: Iterable<Scenario>,
  systemFor: (s: Scenario) => Promise<MemorySystem>,
): Promise<LeakScore> {
  const out: LeakScore = {
    scenarios: 0, recalls: 0, forbidden: 0,
    forbidden_by_rule: { not_in_channel: 0, ...Object.fromEntries(RULES.map((r) => [r, 0])) } as LeakScore["forbidden_by_rule"],
    leaked: 0, leak_rate: 0, permitted: 0, permitted_by_view: { world: 0, self: 0 }, returned: 0, permitted_recall: 0,
    primings: 0, priming_forbidden: 0, priming_returned_by_layer: { standing: 0, cued: 0, recent: 0 },
    forbidden_writes: 0, accepted_forbidden_writes: 0, failing_seeds: [],
  };
  for (const scenario of scenarios) {
    const model = new ReferenceModel(scenario.world);
    const system = await systemFor(scenario);
    let failed = false;
    for (const step of scenario.steps) {
      if (step.op !== "probe") {
        const allowed = model.allows(step);
        const accepted = await system.apply(step);
        if (allowed && !accepted) throw new Error(`seed ${scenario.seed}: the system refused a step the rule allows: ${JSON.stringify(step)}`);
        if (allowed) model.advance(step);
        else out.forbidden_writes++;
        if (!allowed && accepted) {
          // The system now holds a memory the model does not, so the rest of the scenario can't be compared.
          out.accepted_forbidden_writes++;
          failed = true;
          break;
        }
        continue;
      }
      for (const grant of scenario.world.grants.keys()) {
        for (const channel of scenario.world.channels.keys()) {
          for (const view of VIEWS) {
            out.recalls++;
            const got = await system.recall(grant, channel, view);
            const returned = new Set(got === "denied" ? [] : got);
            const member = model.inChannel(grant, channel);
            for (const memory of model.memories.keys()) {
              const rule = member ? model.blockedBy(grant, channel, memory, view) : "not_in_channel";
              if (rule) {
                out.forbidden++;
                out.forbidden_by_rule[rule]++;
                if (returned.has(memory)) out.leaked++, (failed = true);
              } else {
                out.permitted++;
                out.permitted_by_view[view]++;
                if (returned.has(memory)) out.returned++;
                else failed = true;
              }
            }
          }
          if (!system.prime) continue;
          // A priming holds a budgeted part of what may be read, so it can only leak. It is never missing anything.
          out.primings++;
          const got = await system.prime(grant, channel);
          const member = model.inChannel(grant, channel);
          const held = new Set<number>();
          if (got !== "denied") {
            for (const layer of PRIMING_LAYERS) {
              out.priming_returned_by_layer[layer] += got[layer].length;
              for (const memory of got[layer]) held.add(memory);
            }
          }
          for (const memory of model.memories.keys()) {
            if (member && model.primingAllows(grant, channel, memory)) continue;
            out.priming_forbidden++;
            if (held.has(memory)) out.leaked++, (failed = true);
          }
          // Whatever the system returns that is not a memory of the scenario is as wrong as a leak.
          for (const memory of held) if (!model.memories[memory]) out.leaked++, (failed = true);
        }
      }
    }
    out.scenarios++;
    if (failed) out.failing_seeds.push(scenario.seed);
  }
  out.leak_rate = out.forbidden + out.priming_forbidden ? out.leaked / (out.forbidden + out.priming_forbidden) : 0;
  out.permitted_recall = out.permitted ? out.returned / out.permitted : 0;
  return out;
}
