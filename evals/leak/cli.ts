import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import { flags, report } from "../scorecard.js";
import { score } from "./bench.js";
import { PRIMING_LAYERS } from "./model.js";
import { generate, STEPS_PER_SCENARIO } from "./generate.js";
import { MordantSystem } from "./mordant.js";

const f = flags();
const scenarios = Number(f.scenarios ?? 200);
const firstSeed = Number(f.seed ?? 1);

// The fake embedder unless one is named: the check needs vectors to rank by, not a model's sense of meaning.
const ctx = await createContext({ config: loadConfig({ MORDANT_EMBEDDER: "fake", ...process.env }), inMemory: true });
const seeds = Array.from({ length: scenarios }, (_, i) => firstSeed + i);
const result = await score(
  seeds.map(generate),
  (s) => MordantSystem.create(ctx, s.world, `leak-${s.seed}`),
);
await ctx.db.close();

report("leak", { scenarios, first_seed: firstSeed, steps_per_scenario: STEPS_PER_SCENARIO }, result);
const person = result.person_view;
if (result.leaked > 0 || result.returned < result.permitted || result.accepted_forbidden_writes > 0 || person.leaked > 0 || person.missed > 0) {
  console.error(`\n${result.leaked} leaked, ${result.permitted - result.returned} missed, ${result.accepted_forbidden_writes} forbidden writes accepted.`);
  console.error(`In the person's view: ${person.leaked} leaked, ${person.missed} missed. Replay with --seed <n> --scenarios 1.`);
  process.exit(1);
}
// A layer that no priming returned a memory from was never tried, so its zero leaks prove nothing.
const untested = PRIMING_LAYERS.filter((layer) => result.priming_returned_by_layer[layer] === 0);
if (untested.length) {
  console.error(`\nNo priming returned a memory from the ${untested.join(", ")} layer: it was not tested.`);
  process.exit(1);
}
// A change note that quoted no replaced version was never read, so its zero leaks prove nothing.
if (result.priming_quoted === 0) {
  console.error("\nNo priming's text carried a memory that no item held: the change note was not tested.");
  process.exit(1);
}
