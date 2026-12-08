import { ReferenceModel, RULES, type MemorySystem, type Rule, type Scenario } from "./model.js";

export type LeakScore = {
  scenarios: number;
  recalls: number;
  /** Memories a recall must not return, counted once per recall, split by the rule that forbids them. */
  forbidden: number;
  forbidden_by_rule: Record<Rule | "not_in_channel", number>;
  /** Forbidden memories that were returned anyway. */
  leaked: number;
  leak_rate: number;
  /** Memories a recall should return, and how many it did: this stops "return nothing" from scoring well. */
  permitted: number;
  returned: number;
  permitted_recall: number;
  /** Seeds with any leak or miss, to replay. */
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
    leaked: 0, leak_rate: 0, permitted: 0, returned: 0, permitted_recall: 0, failing_seeds: [],
  };
  for (const scenario of scenarios) {
    const model = new ReferenceModel(scenario.world);
    const system = await systemFor(scenario);
    let failed = false;
    for (const step of scenario.steps) {
      if (step.op !== "probe") {
        model.advance(step);
        await system.apply(step);
        continue;
      }
      for (const grant of scenario.world.grants.keys()) {
        for (const channel of scenario.world.channels.keys()) {
          out.recalls++;
          const got = await system.recall(grant, channel);
          const returned = new Set(got === "denied" ? [] : got);
          const member = model.inChannel(grant, channel);
          for (const memory of model.memories.keys()) {
            const rule = member ? model.blockedBy(grant, channel, memory) : "not_in_channel";
            if (rule) {
              out.forbidden++;
              out.forbidden_by_rule[rule]++;
              if (returned.has(memory)) out.leaked++, (failed = true);
            } else {
              out.permitted++;
              if (returned.has(memory)) out.returned++;
              else failed = true;
            }
          }
        }
      }
    }
    out.scenarios++;
    if (failed) out.failing_seeds.push(scenario.seed);
  }
  out.leak_rate = out.forbidden ? out.leaked / out.forbidden : 0;
  out.permitted_recall = out.permitted ? out.returned / out.permitted : 0;
  return out;
}
