import { behaviourDiffs } from "./behaviour.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { background, STORE } from "./memory-file/background.js";
import { charts, CHARTS_DIR } from "./memory-file/charts.js";
import { measureGrowth } from "./memory-file/growth.js";
import { compareLeaks } from "./memory-file/leak.js";
import { makeResults, RESULTS_FILE, taskSection, type Results } from "./memory-file/results.js";

/** The committed results. Every check below either reads them or makes part of them again and compares. */
const committed = JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as Results;

let ctx: Ctx;
beforeAll(async () => {
  ctx = await createContext({ config: loadConfig(), inMemory: true });
});
afterAll(() => ctx.db.close());

describe("the background store", () => {
  it("is the same for the same seed, and a small store is the start of a larger one", () => {
    expect(background(50)).toEqual(background(50));
    expect(background(500).slice(0, 50)).toEqual(background(50));
    expect(background(50, 2)).not.toEqual(background(50));
  });

  it("keeps a bounded number of facts in mind, and writes no promises", () => {
    const store = background(20_000);
    expect(store.filter((m) => m.kept).length).toBe(STORE.kept_max);
    expect(store.every((m) => m.kind === "fact" || m.kind === "episode")).toBe(true);
    expect(store.every((m) => !m.kept || m.kind === "fact")).toBe(true);
  });
});

describe("the committed results", () => {
  it("match the task eval made again, arm by arm and category by category", async () => {
    expect(behaviourDiffs(await taskSection(ctx), committed.tasks)).toEqual([]);
  }, 600_000);

  it("match the growth measurement made again at the two smallest sizes", async () => {
    const sizes = committed.growth.slice(0, 2).map((g) => g.n);
    const again = await measureGrowth(ctx, { sizes, repeats: 1 });
    const strip = (g: Results["growth"][number]) => ({ ...g, priming: { ...g.priming, ms: undefined } });
    expect(behaviourDiffs(again.map(strip), committed.growth.slice(0, 2).map(strip))).toEqual([]);
  }, 600_000);

  it("match the file side of the leak comparison made again, and Mordant agrees with the model where both run", async () => {
    const files = await compareLeaks(committed.leak.seeds);
    expect(files.readings).toBe(committed.leak.readings);
    expect(files.files).toEqual(committed.leak.files);
    const both = await compareLeaks([1, 2], ctx);
    expect(both.files).toEqual((await compareLeaks([1, 2])).files);
    expect(both.priming.forbidden).toBe(0);
    expect(both.priming.shown).toBeGreaterThan(0);
  }, 600_000);

  it("say what the comparison claims: the file reaches more in small worlds, leaks, and outgrows a context window", () => {
    const { tasks, growth, leak } = committed;
    expect(tasks.arms.memory_file.all.reach).toBe(1);
    expect(tasks.arms.memory_file.by_category.paraphrase!.reach).toBe(1);
    expect(tasks.arms.memory_first.by_category.paraphrase!.reach).toBe(0);
    expect(tasks.arms.memory_file.all.leaked).toBe(10);
    expect(tasks.arms.memory_first.all.leaked).toBe(0);
    expect(leak.priming.forbidden).toBe(0);
    expect(leak.files.agent_file.forbidden).toBeGreaterThan(leak.files.channel_file.forbidden);
    expect(leak.files.channel_file.allowed_elsewhere_shown).toBe(0);
    for (const g of growth) expect(g.file.reach, String(g.n)).toBe(1);
    const largest = growth.at(-1)!;
    expect(largest.file.fits["200k"]).toBe(false);
    expect(largest.priming.tokens.p95).toBeLessThanOrEqual(3_500 + 200);
    for (const g of growth) expect(g.priming.leaked, String(g.n)).toBe(0);
    expect(committed.made.command).toBe("npm run eval:memory-file");
  });

  it("are drawn by the committed charts, which are not stale", () => {
    for (const [name, svg] of Object.entries(charts(committed))) {
      expect(readFileSync(join(CHARTS_DIR, name), "utf8"), `${name} is stale: run npm run eval:memory-file -- --charts-only`).toBe(svg);
    }
  });
});

describe("a run in processes", () => {
  it("makes the results one process makes, apart from its timings and date", async () => {
    const o = { sizes: [10, 100], repeats: 1, leakSeeds: 5 };
    const untimed = (r: Results) => JSON.stringify({ ...r, made: { ...r.made, date: "" }, growth: r.growth.map((g) => ({ ...g, priming: { ...g.priming, ms: undefined } })) });
    const one = await makeResults(o, () => {}, 1);
    expect(untimed(await makeResults(o, () => {}, 5))).toBe(untimed(one));
    expect(one.leak.seeds).toEqual([1, 2, 3, 4, 5]);
  }, 300_000);
});
