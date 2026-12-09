import { describe, expect, it } from "vitest";
// @ts-expect-error The web app is plain JavaScript with no type declarations.
import { HALF_LIFE, layout, strengthAt } from "../src/http/public/river-layout.js";

type Line = { memory: { id: string }; from: number; to: number; replaced: boolean; recalls: number[]; holds: number };
type River = { lines: Line[]; first: number; last: number };

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-09T12:00:00Z");
const today = Math.floor(now / DAY);
const memory = (id: string, made: string, recalled_on: string[] = [], superseded_by: string | null = null) => ({ id, kind: "fact", status: "active", content: id, recorded_at: `${made}T08:00:00Z`, recalled_on, superseded_by });
const flow = (memories: unknown[]): River => layout(memories, now);
const line = (out: River, id: string): Line => out.lines.find((l) => l.memory.id === id)!;

describe("river layout", () => {
  it("runs each memory from the day it was made to today", () => {
    const out = flow([memory("a", "2026-11-01"), memory("b", "2026-12-01")]);
    expect(line(out, "a").to - line(out, "a").from).toBe(38);
    expect(out.first).toBe(line(out, "a").from);
    expect(out.last).toBe(today);
  });

  it("ends a replaced memory on the day the newer one was made", () => {
    const out = flow([memory("old", "2026-11-01", [], "new"), memory("new", "2026-11-20")]);
    expect(line(out, "old")).toMatchObject({ replaced: true, to: line(out, "new").from });
    expect(line(out, "new").replaced).toBe(false);
  });

  it("runs to today when the newer memory is not shown", () => {
    const out = flow([memory("old", "2026-11-01", [], "hidden")]);
    expect(line(out, "old")).toMatchObject({ replaced: false, to: today });
  });

  it("puts what is strongest today first and what was never recalled last", () => {
    const out = flow([memory("never", "2026-12-08"), memory("long ago", "2026-10-01", ["2026-10-02"]), memory("fresh", "2026-10-01", ["2026-12-08", "2026-12-09"])]);
    expect(out.lines.map((l) => l.memory.id)).toEqual(["fresh", "long ago", "never"]);
    expect(line(out, "never").holds).toBe(0);
  });

  it("lifts on a recall and halves the lift every half-life", () => {
    expect(strengthAt([100], 99)).toBe(0);
    expect(strengthAt([100], 100)).toBe(0.5);
    expect(strengthAt([100], 100 + HALF_LIFE)).toBe(0.25);
    expect(strengthAt([100, 100, 100], 100)).toBe(1);
  });

  it("still has a width when every memory was made today", () => {
    const out = flow([memory("a", "2026-12-09")]);
    expect(out.last).toBeGreaterThan(out.first);
  });
});
