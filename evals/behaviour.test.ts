import { describe, expect, it } from "vitest";
import { behaviourDiffs } from "./behaviour.js";

const want = { all: { reach: 0.864, leak: 0, tokens: 1000, missed: ["skill-a:0"] }, priming: { tokens: { mean: 144.167 } }, irrelevant_share: 0.795 };

describe("results made again", () => {
  it("match when only sizes moved within 2%, as a renamed field moves them", () => {
    expect(behaviourDiffs({ all: { reach: 0.864, leak: 0, tokens: 1015, missed: ["skill-a:0"] }, priming: { tokens: { mean: 143.625 } }, irrelevant_share: 0.81 }, want)).toEqual([]);
  });

  it("differ when a size moves by more than 2%", () => {
    expect(behaviourDiffs({ ...want, all: { ...want.all, tokens: 1050 } }, want)).toEqual([".all.tokens: 1050 ≠ 1000 (more than 2% apart)"]);
  });

  it("differ on any change in behaviour, however small", () => {
    expect(behaviourDiffs({ ...want, all: { ...want.all, reach: 0.865 } }, want)).toEqual([".all.reach: 0.865 ≠ 0.864"]);
    expect(behaviourDiffs({ ...want, all: { ...want.all, leak: 1 } }, want)).toEqual([".all.leak: 1 ≠ 0"]);
    expect(behaviourDiffs({ ...want, all: { ...want.all, missed: ["skill-b:0"] } }, want)).toEqual(['.all.missed[0]: "skill-b:0" ≠ "skill-a:0"']);
    expect(behaviourDiffs({ ...want, extra: 1 }, want)).toEqual([".extra: 1 ≠ undefined"]);
  });
});
