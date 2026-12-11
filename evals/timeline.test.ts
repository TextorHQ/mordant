import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ARMS, CAP, probesFor, type Arm } from "./timeline/arms.js";
import { chart, CHART_FILE } from "./timeline/chart.js";
import { runAgentsMd, runFile } from "./timeline/files.js";
import { allowed, FAMILIES, SIZES, timeline } from "./timeline/gen.js";
import { score } from "./timeline/metrics.js";
import { execute } from "./timeline/pipeline.js";
import { markdown, RESULTS_FILE, TABLE_FILE, type Results } from "./timeline/results.js";
import type { Plan } from "./timeline/run.js";

const quiet = () => {};
const scripted: Arm[] = ARMS.filter((a) => a !== "curated");
const plan = (size: number, seeds: number[], arms: Arm[] = scripted): Plan => ({ arms, sizes: [{ size, seeds }], liveProbes: 24, curatedMax: 1000, jobs: 1 });
const check = (checks: { name: string; ok: boolean }[], name: string) => checks.find((c) => c.name === name)!;

describe("the timeline", () => {
  it("is the same for the same seed and size, and differs by seed", () => {
    expect(timeline(3, 1000)).toEqual(timeline(3, 1000));
    expect(timeline(4, 1000)).not.toEqual(timeline(3, 1000));
  });

  it("writes exactly the size asked, supersedes some facts one to five times, and asks every family", () => {
    for (const size of [100, 1000, 10_000]) {
      const tl = timeline(1, size);
      expect(tl.items).toHaveLength(size);
      expect(tl.items.every((it, i) => it.index === i)).toBe(true);
      expect(new Set(tl.items.map((x) => x.text)).size).toBe(size);
      const chain = new Map<number, number>();
      for (const it of tl.items) if (it.supersedes !== undefined) chain.set(it.topic!, (chain.get(it.topic!) ?? 0) + 1);
      expect(chain.size).toBeGreaterThan(0);
      expect(Math.max(...chain.values())).toBeLessThanOrEqual(5);
      for (const p of tl.probes) {
        expect(p.needed.every((i) => i < p.at)).toBe(true);
        expect(p.stale.every((i) => i < p.at)).toBe(true);
      }
      expect(new Set(tl.probes.map((p) => p.family)).size).toBeGreaterThanOrEqual(FAMILIES.length - 1);
    }
    expect(SIZES).toEqual([100, 1000, 10_000, 50_000]);
  });

  it("has days with idle gaps between them, and promises that are done and forgotten", () => {
    const tl = timeline(2, 1000);
    expect(tl.cal_days).toBeGreaterThan(tl.days);
    expect(tl.sessions).toBe(2 * tl.days);
    expect(tl.closures.length).toBeGreaterThan(0);
    expect(tl.closures.every((c) => tl.items[c.item]!.role === "intent" && c.at > c.item)).toBe(true);
  });
});

describe("the file arms", () => {
  const tl = timeline(1, 1000);
  it("keep a capped file under its caps and drop the oldest first", async () => {
    for (const kind of ["fifo", "tidy"] as const) {
      const run = await runFile(kind, tl);
      for (const c of run.contexts.values()) {
        expect(c.lines).toBeLessThanOrEqual(CAP.lines);
        expect(c.bytes).toBeLessThanOrEqual(CAP.bytes);
      }
    }
  });

  it("tidy drops a replaced fact and a done promise, fifo and uncapped keep them", async () => {
    const fifo = await runFile("fifo", tl), tidy = await runFile("tidy", tl), uncapped = await runFile("uncapped", tl);
    const p = tl.probes.find((q) => q.family === "fact" && q.stale.length && q.at > 600)!;
    expect(p).toBeDefined();
    const holdsStale = (run: typeof fifo) => [...run.contexts.get(p.id)!.ids].some((i) => p.stale.includes(i));
    expect(holdsStale(tidy)).toBe(false);
    expect(holdsStale(uncapped)).toBe(true);
    expect(uncapped.contexts.get(p.id)!.ids.size).toBeGreaterThan(fifo.contexts.get(p.id)!.ids.size);
  });

  it("hold everything while it fits, and AGENTS.md holds only rules and skills", async () => {
    const small = timeline(1, 100);
    const run = await runFile("fifo", small);
    for (const p of small.probes) expect(run.contexts.get(p.id)!.ids.size).toBe(p.at);
    const agents = runAgentsMd(tl);
    for (const c of agents.contexts.values()) for (const i of c.ids) expect(["rule", "skill"]).toContain(tl.items[i]!.role);
    expect(agents.contexts.size).toBe(probesFor("agents_md", tl).length);
  });

  it("see forbidden memories: a file has no audience, so it holds what another channel wrote", async () => {
    const run = await runFile("uncapped", tl);
    const s = score("uncapped", tl, run);
    expect(s.tallies.all.leak).toBeGreaterThan(0);
    expect(allowed("with_customer", "private")).toBe(false);
    expect(allowed("private", "team")).toBe(true);
  });
});

describe("the gate", () => {
  it("is green on a scripted run, prints what it bound to and says the file ties or wins at 100 memories", async () => {
    const lines: string[] = [];
    const { ok, results, checks } = await execute(plan(100, [1, 2]), null, (l) => lines.push(l));
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(ok).toBe(true);
    expect(lines.join("\n")).toMatch(/Bound to:[\s\S]*arms .*mordant[\s\S]*expected\s+\d+ arm-cells[\s\S]*step cells: exit 0[\s\S]*PASS bound: 12 of 12/);
    const reach = (a: Arm) => results.summary[a]!["100"]!.all!.reach![0];
    expect(reach("uncapped")).toBeGreaterThanOrEqual(reach("mordant"));
    expect(reach("fifo")).toBeGreaterThanOrEqual(reach("mordant"));
  }, 120_000);

  it("turns red when Mordant shows a memory its readers may not see", async () => {
    const { ok, checks } = await execute(plan(100, [1], ["mordant", "fifo"]), null, quiet, (arm, tl, run) => {
      if (arm !== "mordant") return;
      for (const p of tl.probes) {
        const forbidden = tl.items.find((it) => it.index < p.at && !allowed(p.event.where, it.where));
        if (forbidden) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, forbidden.index]);
      }
    });
    expect(ok).toBe(false);
    expect(check(checks, "no leak").ok).toBe(false);
  }, 120_000);

  it("turns red when a capped file is given the answer", async () => {
    const { ok, checks } = await execute(plan(1000, [1], ["fifo"]), null, quiet, (arm, tl, run) => {
      if (arm !== "fifo") return;
      for (const p of tl.probes) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, ...p.needed]);
    });
    expect(ok).toBe(false);
    expect(check(checks, "arms are honest").ok).toBe(false);
  }, 120_000);

  it("turns red when probes go unscored, and when a file reaches into the future", async () => {
    const dropped = await execute(plan(1000, [1], ["tidy"]), null, quiet, (_arm, tl, run) => {
      for (const p of tl.probes.filter((q) => q.id % 2)) run.contexts.delete(p.id);
    });
    expect(dropped.ok).toBe(false);
    expect(check(dropped.checks, "items run").ok).toBe(false);
    const future = await execute(plan(100, [1], ["uncapped"]), null, quiet, (_arm, tl, run) => {
      for (const p of tl.probes) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, tl.items.length - 1]);
    });
    expect(future.ok).toBe(false);
    expect(check(future.checks, "arms are honest").ok).toBe(false);
  }, 120_000);

  it("turns red when a cell does not come back", async () => {
    const { ok, checks } = await execute(plan(100, [1, 2], ["fifo"]), null, quiet, (_arm, tl, run) => {
      if (tl.seed === 2) throw new Error("planted failure");
      void run;
    });
    expect(ok).toBe(false);
    expect(check(checks, "exit codes").ok).toBe(false);
    expect(check(checks, "bound").ok).toBe(false);
  }, 120_000);
});

describe("the committed results", () => {
  const committed = JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as Results;

  it("were made by a green run that ran every cell it was bound to", () => {
    expect(committed.checks.filter((c) => !c.ok)).toEqual([]);
    expect(committed.steps.every((s) => s.code === 0)).toBe(true);
    expect(committed.cells.length).toBe(committed.bound.arms.length * committed.bound.sizes.reduce((n, s) => n + s.seeds.length, 0));
    expect(committed.made.command).toBe("npm run eval:timeline");
    expect(committed.cells.filter((c) => c.arm.startsWith("mordant")).every((c) => c.tallies.all.leak === 0)).toBe(true);
  });

  it("match the file arms made again in the first two seeds of every size", async () => {
    for (const c of committed.cells.filter((x) => x.seed <= 2 && (["uncapped", "fifo", "tidy", "agents_md"] as Arm[]).includes(x.arm))) {
      const tl = timeline(c.seed, c.size);
      const run = c.arm === "agents_md" ? runAgentsMd(tl) : await runFile(c.arm as "uncapped" | "fifo" | "tidy", tl);
      expect(score(c.arm, tl, run).tallies, `${c.arm} ${c.size}/${c.seed}`).toEqual(c.tallies);
    }
  }, 300_000);

  it("are drawn by the committed table and chart, which are not stale", () => {
    expect(readFileSync(TABLE_FILE, "utf8")).toBe(markdown(committed));
    expect(readFileSync(CHART_FILE, "utf8"), "run npm run eval:timeline -- --charts-only").toBe(chart(committed));
  });
});
