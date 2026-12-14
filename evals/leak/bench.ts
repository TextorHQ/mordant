import {
  PRIMING_LAYERS, ReferenceModel, RULES, VIEWS, type PersonLook, type PrimingLayer, type MemorySystem, type Rule, type Scenario, type View,
} from "./model.js";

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
  /**
   * The words of a priming, read as text (each layer's text and each item's change note). Each memory whose words the text carries
   * is held to a looser reading than an item: the model must say the reader could see it were it active, with state and end left out.
   * `priming_quoted` counts the memories the text carried that no item held (a change note quoting a replaced version), once per priming:
   * a zero means the note was never read. `priming_text_forbidden` counts the memories the text must not carry, once per priming.
   */
  priming_quoted: number;
  priming_text_forbidden: number;
  /**
   * A person reading their own mind: each look is one person at one probe, and what it counts is one decision per memory and
   * reading (the list, the list of each mind, the page, the file, the release of a mark, a project's files), plus each counted
   * memory of the summary. A forbidden memory shown is a leak. A permitted one withheld is a miss.
   */
  person_view: { looks: number; forbidden: number; leaked: number; permitted: number; returned: number; missed: number };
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
    priming_quoted: 0, priming_text_forbidden: 0,
    person_view: { looks: 0, forbidden: 0, leaked: 0, permitted: 0, returned: 0, missed: 0 },
    forbidden_writes: 0, accepted_forbidden_writes: 0, failing_seeds: [],
  };
  const person = out.person_view;
  /** Holds one reading of a person's view to what it should show, over the memories asked about. */
  const compare = (got: number[], want: number[], asked: number[], known: number) => {
    const shown = new Set(got);
    const wanted = new Set(want);
    for (const memory of asked) {
      if (wanted.has(memory)) {
        person.permitted++;
        if (shown.has(memory)) person.returned++;
        else person.missed++;
      } else {
        person.forbidden++;
        if (shown.has(memory)) person.leaked++;
      }
    }
    // A memory the scenario never made is as wrong as a leak.
    for (const memory of shown) if (memory < 0 || memory >= known) person.leaked++;
  };
  const compareLook = (got: PersonLook, want: PersonLook, these: number[], known: number) => {
    compare(got.mind, want.mind, these, known);
    for (const [k, list] of want.byMind.entries()) compare(got.byMind[k] ?? [], list, these, known);
    // The summary counts memories, so a count that is too high leaks and one that is too low misses.
    for (const key of new Set([...Object.keys(got.summary), ...Object.keys(want.summary)])) {
      const [g, w] = [got.summary[key] ?? 0, want.summary[key] ?? 0];
      person.permitted += w;
      person.returned += Math.min(g, w);
      person.missed += Math.max(0, w - g);
      person.leaked += Math.max(0, g - w);
    }
    compare(Object.keys(got.item).map(Number), Object.keys(want.item).map(Number), these, known);
    for (const [i, w] of Object.entries(want.item)) {
      const g = got.item[Number(i)];
      if (!g) continue;
      for (const field of ["versions", "derivedFrom", "derivedInto", "associated"] as const) compare(g[field], w[field], these, known);
    }
    compare(got.media, want.media, these, known);
    compare(got.released, want.released, these, known);
    for (const [k, list] of want.published.entries()) compare(got.published[k] ?? [], list, these, known);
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
          // The text is held to a looser rule than the items: a change note may quote a version that is no longer active. The items
          // are already held to the stricter one above, so only a memory no item holds is read here.
          const quoted = new Set(got === "denied" ? [] : got.quoted ?? []);
          for (const memory of model.memories.keys()) {
            if (held.has(memory)) continue;
            if (member && model.couldSeeIfActive(grant, channel, memory)) {
              if (quoted.has(memory)) out.priming_quoted++;
              continue;
            }
            out.priming_text_forbidden++;
            if (quoted.has(memory)) out.leaked++, (failed = true);
          }
          for (const memory of quoted) if (!model.memories[memory]) out.leaked++, (failed = true);
          // Whatever the system returns that is not a memory of the scenario is as wrong as a leak.
          for (const memory of held) if (!model.memories[memory]) out.leaked++, (failed = true);
        }
      }
      if (system.look) {
        const these = [...model.memories.keys()];
        const unkept = these.filter((i) => !model.memories[i]!.kept);
        for (let p = 0; p < scenario.world.people; p++) {
          const before = person.leaked + person.missed;
          person.looks++;
          compareLook(await system.look(p, these, unkept), await model.look(p, these, unkept), these, model.memories.length);
          if (person.leaked + person.missed > before) failed = true;
        }
      }
    }
    out.scenarios++;
    if (failed) out.failing_seeds.push(scenario.seed);
  }
  const decisions = out.forbidden + out.priming_forbidden + out.priming_text_forbidden;
  out.leak_rate = decisions ? out.leaked / decisions : 0;
  out.permitted_recall = out.permitted ? out.returned / out.permitted : 0;
  return out;
}
