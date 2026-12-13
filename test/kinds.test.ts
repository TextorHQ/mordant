import { expect, it } from "vitest";
import { MEMORY_KINDS } from "../src/domain.js";
import { KIND_RULES, isProposal } from "../src/domain/kinds.js";

it("gives every kind a row, and only those", () => {
  expect(Object.keys(KIND_RULES).sort()).toEqual([...MEMORY_KINDS].sort());
});

it("keeps the rules each kind had before the table", () => {
  expect(MEMORY_KINDS.filter((k) => KIND_RULES[k].sharedMind)).toEqual(["episode", "fact", "intent"]);
  expect(MEMORY_KINDS.filter((k) => KIND_RULES[k].writer === "agent")).toEqual(["trait", "adaptation", "narrative"]);
  expect(MEMORY_KINDS.filter((k) => KIND_RULES[k].standing !== null).sort((a, b) => KIND_RULES[a].standing! - KIND_RULES[b].standing!)).toEqual(["trait", "adaptation", "narrative", "skill", "fact"]);
  expect(KIND_RULES.narrative.current).toEqual({ by: "one_per", key: ["agent", "audience"] });
  expect(KIND_RULES.skill.current).toEqual({ by: "one_per", key: ["owner", "audience", "skill_name"] });
  for (const k of ["episode", "fact", "intent", "trait", "adaptation"] as const) expect(KIND_RULES[k].current).toEqual({ by: "explicit" });
  expect(MEMORY_KINDS.map((k) => [k, isProposal(k, false), isProposal(k, true)])).toEqual(
    MEMORY_KINDS.map((k) => [k, ["trait", "adaptation", "narrative"].includes(k), ["trait", "adaptation", "narrative", "skill"].includes(k)]),
  );
});
