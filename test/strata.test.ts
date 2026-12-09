import { describe, expect, it } from "vitest";
// @ts-expect-error The web app is plain JavaScript with no type declarations.
import { layout } from "../src/http/public/strata-layout.js";

type Block = { memory: { id: string }; first: number; last: number; row: number; ground: Set<string> };
type Layout = { blocks: Block[]; columns: number; rows: number };

const memory = (id: string, minute: number, derived_from: string[] = []) => ({ id, kind: "episode", status: "active", content: id, recorded_at: `2026-12-09T00:${String(minute).padStart(2, "0")}:00Z`, derived_from });
const at = (out: Layout, id: string): Block => out.blocks.find((b) => b.memory.id === id)!;
const lay = (memories: unknown[]): Layout => layout(memories);

describe("strata layout", () => {
  it("puts what was built from nothing on the ground, oldest first", () => {
    const out = lay([memory("b", 2), memory("a", 1), memory("c", 3)]);
    expect(out.columns).toBe(3);
    expect(out.rows).toBe(1);
    expect(["a", "b", "c"].map((id) => at(out, id).first)).toEqual([0, 1, 2]);
  });

  it("makes a built memory as wide as its ground and puts it above", () => {
    const out = lay([memory("a", 1), memory("b", 2), memory("c", 3), memory("fact", 4, ["a", "c"])]);
    expect(at(out, "fact")).toMatchObject({ first: 0, last: 2, row: 1 });
    expect([...at(out, "fact").ground].sort()).toEqual(["a", "c"]);
  });

  it("stacks a memory built from a built memory, and keeps its ground", () => {
    const out = lay([memory("a", 1), memory("b", 2), memory("fact", 3, ["a", "b"]), memory("schema", 4, ["fact"])]);
    expect(at(out, "schema")).toMatchObject({ first: 0, last: 1, row: 2 });
    expect(at(out, "schema").ground.size).toBe(2);
    expect(out.rows).toBe(3);
  });

  it("gives two memories over the same ground a row each", () => {
    const out = lay([memory("a", 1), memory("b", 2), memory("x", 3, ["a", "b"]), memory("y", 4, ["a", "b"])]);
    expect(new Set([at(out, "x").row, at(out, "y").row])).toEqual(new Set([1, 2]));
  });

  it("treats a memory whose sources are not shown as ground", () => {
    const out = lay([memory("a", 1), memory("fact", 2, ["not-shown"])]);
    expect(at(out, "fact").row).toBe(0);
    expect(out.columns).toBe(2);
  });

  it("places every memory even when the data loops", () => {
    const out = lay([memory("a", 1, ["b"]), memory("b", 2, ["a"])]);
    expect(out.blocks).toHaveLength(2);
  });
});
