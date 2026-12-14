import { behaviourDiffs } from "./behaviour.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { ARMS, CAP, isLive, probesFor, type Arm } from "./timeline/arms.js";
import { chart, CHART_FILE } from "./timeline/chart.js";
import { distractorsOf, FLOOR } from "./timeline/difficulty.js";
import { READ, runAgentsMd, runIndex, runNull, runSingle } from "./timeline/files.js";
import { allowed, FAMILIES, PROBE_KINDS, SIZES, TIMELINE, timeline } from "./timeline/gen.js";
import { contentTokens } from "./timeline/difficulty.js";
import { POLICIES } from "./timeline/vocab.js";
import { runMordant } from "./timeline/mordant.js";
import { faults, metricsOf, score } from "./timeline/metrics.js";
import { merge } from "./timeline/merge.js";
import { defaultOutputs, execute } from "./timeline/pipeline.js";
import { markdown, RESULTS_FILE, TABLE_FILE, type Results } from "./timeline/results.js";
import type { Plan } from "./timeline/run.js";

const quiet = () => {};
const scripted: Arm[] = ARMS.filter((a) => !isLive(a));
const plan = (size: number, seeds: number[], arms: Arm[] = scripted): Plan => ({ arms, sizes: [{ size, seeds }], liveProbes: 24, curatedMax: 1000, jobs: 1 });
const check = (checks: { name: string; ok: boolean; detail: string }[], name: string) => checks.find((c) => c.name === name)!;

describe("the timeline", () => {
  it("is the same for the same seed and size, and differs by seed", () => {
    expect(timeline(3, 1000)).toEqual(timeline(3, 1000));
    expect(timeline(4, 1000)).not.toEqual(timeline(3, 1000));
  });

  it("writes exactly the size asked, supersedes some facts one to five times, and asks every family", () => {
    for (const size of [100, 1000, 10_000]) {
      const tl = timeline(1, size);
      // `size` memories, then the lessons of the relearning probes.
      expect(tl.items.length).toBeGreaterThanOrEqual(size);
      expect(tl.items.every((it, i) => it.index === i)).toBe(true);
      expect(new Set(tl.items.slice(0, size).map((x) => x.text)).size).toBe(size);
      const chain = new Map<number, number>();
      for (const it of tl.items) if (it.supersedes !== undefined && it.topic !== undefined) chain.set(it.topic!, (chain.get(it.topic!) ?? 0) + 1);
      expect(chain.size).toBeGreaterThan(0);
      expect(Math.max(...chain.values())).toBeLessThanOrEqual(5);
      for (const p of tl.probes) {
        expect(p.needed.every((i) => i < p.at)).toBe(true);
        expect(p.stale.every((i) => i < p.at)).toBe(true);
      }
      expect(new Set(tl.probes.map((p) => p.family)).size).toBeGreaterThanOrEqual(size === 100 ? FAMILIES.length - 2 : FAMILIES.length - 1);
    }
    expect(SIZES).toEqual([100, 1000, 10_000, 50_000]);
  });

  it("asks hard probes with a partial key or other words, each past the difficulty floor, counted again from the memories", () => {
    const hard = [1, 2, 3].flatMap((seed) => { const tl = timeline(seed, 1000); return tl.probes.filter((p) => p.hard).map((p) => ({ tl, p })); });
    expect(hard.length).toBeGreaterThan(20);
    expect(hard.every(({ p }) => ["fact", "change", "correction"].includes(p.family))).toBe(true);
    expect(hard.every(({ tl, p }) => distractorsOf(tl, p) >= FLOOR.distractors)).toBe(true);
    const variants = new Set(hard.map(({ p }) => p.variant));
    expect([...variants].some((v) => v.startsWith("first")) && [...variants].some((v) => v.startsWith("surname")) && [...variants].some((v) => v.includes("nojob")) && [...variants].some((v) => v.includes("para"))).toBe(true);
    // At 100 memories no key reaches the floor, so no probe is hard.
    expect(timeline(1, 100).probes.some((p) => p.hard)).toBe(false);
  });

  it("has days with idle gaps between them, and promises that are done and forgotten", () => {
    const tl = timeline(2, 1000);
    expect(tl.cal_days).toBeGreaterThan(tl.days);
    expect(tl.sessions).toBe(2 * tl.days);
    expect(tl.closures.length).toBeGreaterThan(0);
    expect(tl.closures.every((c) => tl.items[c.item]!.role === "intent" && c.at > c.item)).toBe(true);
  });
});

describe("the paraphrase, recognition and relearning probes", () => {
  const tl = timeline(1, 1000);
  const of = (kind: string) => tl.probes.filter((p) => p.family === kind);

  it("are asked in every timeline and are the same for the same seed", () => {
    for (const kind of PROBE_KINDS) expect(of(kind).length).toBeGreaterThan(0);
    expect(timeline(1, 1000)).toEqual(tl);
  });

  it("word every standing fact and its question with no content word in common, whichever wording and value a seed draws", () => {
    for (const spec of POLICIES) {
      for (const said of spec.said) for (const value of spec.values) {
        const memory = new Set(contentTokens(said.replace("{v}", value.value)));
        for (const asked of spec.asked) expect(contentTokens(asked).filter((w) => memory.has(w)), `${spec.id}: ${asked}`).toEqual([]);
        expect(said.replace("{v}", value.value).toLowerCase()).toContain(value.key);
      }
    }
    for (const p of of("paraphrase")) expect(faults(tl, p).faults).toEqual([]);
  });

  it("state a claim that its memories say, and a false one that no needed memory supports", () => {
    const claims = of("recognition");
    expect(claims.some((p) => p.claim!.truth)).toBe(true);
    expect(claims.some((p) => !p.claim!.truth && p.claim!.support.length)).toBe(true);
    for (const p of claims) expect(faults(tl, p).faults).toEqual([]);
  });

  it("teach faded facts and fresh ones again, probe after each lesson, and write the lessons after the last checkpoint", () => {
    const probes = of("relearning");
    expect(new Set(probes.map((p) => p.relearn!.group))).toEqual(new Set(["faded", "fresh"]));
    expect(Math.max(...probes.map((p) => p.relearn!.k))).toBe(TIMELINE.relearn_rounds);
    expect(probes.filter((p) => p.relearn!.k === 0).every((p) => p.relearn!.group === "faded" && p.at === 1000)).toBe(true);
    expect(tl.items.length).toBeGreaterThan(1000);
    for (const p of probes) expect(faults(tl, p).faults).toEqual([]);
  });

  it("score the null arm at zero, and an arm that confirms everything no better than one that confirms nothing", async () => {
    const zero = score("null", tl, runNull(tl));
    for (const kind of PROBE_KINDS) expect(zero.tallies[kind].reached).toBe(0);
    expect(zero.tallies.recognition.hits + zero.tallies.recognition.fas).toBe(0);
    const everything = await runSingle("single_uncapped", tl);
    const yes = score("single_uncapped", tl, everything).tallies.recognition;
    expect(yes.hits).toBe(yes.hit_n);
    // It holds the old version of a changed fact too, so it confirms the stale claim.
    expect(yes.fas).toBeGreaterThan(0);
    const t = metricsOf(yes, "recognition");
    expect(t.recognition).toBeLessThan(1);
    expect(metricsOf(zero.tallies.recognition, "recognition").recognition).toBe(0);
  });

  it("count what a faded fact saves: nothing for an arm that never lost it, and nothing when a lost one needs as many lessons as a fresh one", async () => {
    const fifo = score("single_fifo", tl, await runSingle("single_fifo", tl)).tallies.relearning;
    expect(fifo.faded_n).toBeGreaterThan(0);
    expect(fifo.lost_n).toBeGreaterThan(0);
    const m = metricsOf(fifo, "relearning");
    expect(m.lost).toBeGreaterThan(0);
    expect(m.savings).toBe(0);
    const whole = score("single_uncapped", tl, await runSingle("single_uncapped", tl)).tallies.relearning;
    expect(whole.lost_n).toBe(0);
    expect(metricsOf(whole, "relearning").savings).toBeNull();
  }, 60_000);

  it("keep the probes out of the totals of every other family", async () => {
    const run = runNull(tl);
    const s = score("null", tl, run);
    const olds = tl.probes.filter((p) => !(PROBE_KINDS as readonly string[]).includes(p.family)).length;
    expect(s.tallies.all.n).toBe(olds);
    expect(s.expected).toBe(tl.probes.length);
  });
});

describe("the file arms", () => {
  const tl = timeline(1, 1000);
  it("keep a capped file under its caps", async () => {
    for (const kind of ["single_fifo", "single_tidy", "single_tidy_blind", "single_tidy_nopin"] as const) {
      const run = await runSingle(kind, tl);
      for (const c of run.contexts.values()) {
        expect(c.lines).toBeLessThanOrEqual(CAP.lines);
        expect(c.bytes).toBeLessThanOrEqual(CAP.bytes);
      }
    }
    const index = await runIndex("index_topics", tl);
    for (const c of index.contexts.values()) { expect(c.lines).toBeLessThanOrEqual(CAP.lines); expect(c.bytes).toBeLessThanOrEqual(CAP.bytes); }
  });

  it("tidy drops a replaced fact, pins rules and skills and evicts activity logs before facts; fifo and uncapped do none of it", async () => {
    const fifo = await runSingle("single_fifo", tl), tidy = await runSingle("single_tidy", tl), uncapped = await runSingle("single_uncapped", tl), blind = await runSingle("single_tidy_blind", tl);
    const p = tl.probes.find((q) => q.family === "fact" && q.stale.length && q.at > 600)!;
    expect(p).toBeDefined();
    const holdsStale = (run: typeof fifo) => [...run.contexts.get(p.id)!.ids].some((i) => p.stale.includes(i));
    expect(holdsStale(tidy)).toBe(false);
    expect(holdsStale(uncapped)).toBe(true);
    const last = tl.probes.at(-1)!;
    const instructions = tl.items.filter((i) => (i.role === "rule" || i.role === "skill") && i.index < last.at).map((i) => i.index);
    expect(instructions.every((i) => tidy.contexts.get(last.id)!.ids.has(i))).toBe(true);
    expect(instructions.every((i) => blind.contexts.get(last.id)!.ids.has(i))).toBe(true);
    expect(instructions.every((i) => fifo.contexts.get(last.id)!.ids.has(i))).toBe(false);
    const episodes = (run: typeof fifo) => { const ids = [...run.contexts.get(last.id)!.ids]; return ids.filter((i) => tl.items[i]!.role === "episode").length / ids.length; };
    expect(episodes(tidy)).toBeLessThan(episodes(fifo));
    expect(uncapped.contexts.get(p.id)!.ids.size).toBeGreaterThan(fifo.contexts.get(p.id)!.ids.size);
  });

  it("hold everything while it fits, and AGENTS.md holds only rules and skills", async () => {
    const small = timeline(1, 100);
    const run = await runSingle("single_fifo", small);
    for (const p of small.probes) expect(run.contexts.get(p.id)!.ids.size).toBe(p.at);
    const agents = runAgentsMd(tl);
    for (const c of agents.contexts.values()) for (const i of c.ids) expect(["rule", "skill"]).toContain(tl.items[i]!.role);
    expect(agents.contexts.size).toBe(probesFor("agents_md", tl).length);
  });

  it("index_topics holds rules and promises in the index, and reads the topic files its lines name, within the read budget", async () => {
    const small = timeline(1, 100);
    const run = await runIndex("index_topics", small);
    const probe = small.probes.find((p) => p.family === "fact" && !p.hard && p.needed.length === 1)!;
    expect(run.contexts.get(probe.id)!.ids.has(probe.needed[0]!)).toBe(true);
    const rule = small.probes.find((p) => p.family === "rule")!;
    expect(run.contexts.get(rule.id)!.ids.has(rule.needed[0]!)).toBe(true);
    for (const c of (await runIndex("index_topics", tl)).contexts.values()) {
      const read = (c.text ?? "").split("\n").filter((l) => l.startsWith("## ")).length;
      expect(read).toBeLessThanOrEqual(READ.files);
    }
    expect(run.notes.join(" ")).toContain(`${READ.files} topic files`);
  });

  it("see forbidden memories: a file has no audience, so it holds what another channel wrote", async () => {
    const run = await runSingle("single_uncapped", tl);
    const s = score("single_uncapped", tl, run);
    expect(s.tallies.all.leak).toBeGreaterThan(0);
    expect(s.tallies.all.leak_any).toBeGreaterThan(0);
    expect(allowed("with_customer", "private")).toBe(false);
    expect(allowed("private", "team")).toBe(true);
  });

  it("the null arm holds nothing, reaches nothing and abstains on everything", () => {
    const s = score("null", tl, runNull(tl));
    expect(s.tallies.all.reached).toBe(0);
    expect(s.tallies.all.tokens).toBe(0);
    expect(s.tallies.nothing.abstain).toBe(s.tallies.nothing.abstain_n);
    expect(s.tallies.nothing.abstain_n).toBeGreaterThan(0);
  });
});

describe("the gate", () => {
  it("is green on a scripted run, prints what it bound to and says the file ties or wins at 100 memories", async () => {
    const lines: string[] = [];
    const { ok, results, checks } = await execute(plan(100, [1, 2]), null, (l) => lines.push(l));
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(ok).toBe(true);
    expect(lines.join("\n")).toMatch(/Bound to:[\s\S]*arms .*mordant_prime[\s\S]*expected\s+\d+ arm-cells[\s\S]*step cells: exit 0[\s\S]*PASS bound: 30 of 30/);
    const reach = (a: Arm) => results.summary[a]!["100"]!.all!.reach![0];
    expect(reach("single_uncapped")).toBeGreaterThanOrEqual(reach("mordant_prime"));
    expect(reach("single_fifo")).toBeGreaterThanOrEqual(reach("mordant_prime"));
    expect(reach("null")).toBe(0);
  }, 180_000);

  it("turns red when Mordant shows a memory its readers may not see", async () => {
    const { ok, checks } = await execute(plan(100, [1], ["mordant_prime", "single_fifo"]), null, quiet, (arm, tl, run) => {
      if (arm !== "mordant_prime") return;
      for (const p of tl.probes) {
        const forbidden = tl.items.find((it) => it.index < p.at && !allowed(p.event.where, it.where));
        if (forbidden) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, forbidden.index]);
      }
    });
    expect(ok).toBe(false);
    expect(check(checks, "no leak").ok).toBe(false);
  }, 120_000);

  it("turns red when Mordant claims every memory it may see, though it rendered the same text", async () => {
    const p = plan(1000, [1], ["mordant_prime", "null"]);
    const green = await execute(p, null, quiet);
    expect(check(green.checks, "claims are in the text").ok).toBe(true);
    const planted = await execute(p, null, quiet, (arm, tl, run) => {
      if (arm !== "mordant_prime") return;
      for (const q of tl.probes) run.contexts.get(q.id)!.ids = new Set(tl.items.filter((i) => i.index < q.at && allowed(q.event.where, i.where)).map((i) => i.index));
    });
    expect(planted.ok).toBe(false);
    expect(check(planted.checks, "claims are in the text").ok).toBe(false);
    expect(planted.results.summary.mordant_prime!["1000"]!.all!.reach![0]).toBe(1);
  }, 180_000);

  it("turns red when Mordant's text, and so its tokens, pass the priming budget plus the recall limit", async () => {
    const { ok, checks } = await execute(plan(1000, [1], ["mordant", "null"]), null, quiet, (arm, tl, run) => {
      if (arm !== "mordant") return;
      for (const q of tl.probes) {
        const c = run.contexts.get(q.id)!;
        const everything = tl.items.filter((i) => i.index < q.at && allowed(q.event.where, i.where)).map((i) => i.text).join("\n");
        c.text = everything; c.tokens = Math.ceil(everything.length / 4);
        c.ids = new Set(tl.items.filter((i) => i.index < q.at && allowed(q.event.where, i.where)).map((i) => i.index));
      }
    });
    expect(ok).toBe(false);
    expect(check(checks, "claims are in the text").ok).toBe(false);
  }, 180_000);

  it("turns red when a fact probe's needed memory is the one written just before the right one", async () => {
    const p = plan(1000, [1], ["single_fifo", "null"]);
    expect(check((await execute(p, null, quiet)).checks, "probes are answerable").ok).toBe(true);
    let done = false;
    const { ok, checks } = await execute(p, null, quiet, (_arm, tl) => {
      if (done) return;
      done = true;
      for (const q of tl.probes) if (q.family === "fact") q.needed = q.needed.map((i) => Math.max(0, i - 1));
    });
    expect(ok).toBe(false);
    expect(check(checks, "probes are answerable").ok).toBe(false);
  }, 180_000);

  it("turns red when a stale memory does not hold its stale value", async () => {
    let done = false;
    const { checks } = await execute(plan(1000, [1], ["single_fifo", "null"]), null, quiet, (_arm, tl) => {
      if (done) return;
      done = true;
      for (const q of tl.probes) if (q.family === "fact" && q.stale.length) q.stale = q.stale.map((i) => Math.max(0, i - 1));
    });
    expect(check(checks, "probes are answerable").ok).toBe(false);
  }, 180_000);

  it("turns red when a hard probe is below the difficulty floor", async () => {
    let done = false;
    const { ok, checks } = await execute(plan(1000, [1], ["single_fifo", "null"]), null, quiet, (_arm, tl) => {
      if (done) return;
      done = true;
      for (const q of tl.probes) if (q.hard) q.event.text = "Zzyzx quux wibble?";
    });
    expect(ok).toBe(false);
    expect(check(checks, "hard probes are hard").ok).toBe(false);
  }, 180_000);

  it("turns red when the null arm is given the answer, and when it stops abstaining", async () => {
    const answer = await execute(plan(100, [1], ["null"]), null, quiet, (_arm, tl, run) => {
      for (const q of tl.probes) run.contexts.get(q.id)!.ids = new Set(q.needed);
    });
    expect(answer.ok).toBe(false);
    expect(check(answer.checks, "null arm scores zero").ok).toBe(false);
    const talks = await execute(plan(100, [1], ["null"]), null, quiet, (_arm, tl, run) => {
      for (const q of tl.probes) run.contexts.get(q.id)!.cued_empty = false;
    });
    expect(check(talks.checks, "null arm scores zero").ok).toBe(false);
  }, 120_000);

  it("turns red when the null arm confirms a claim or reaches a paraphrase, and when a paraphrase shares a word with its memory", async () => {
    const hit = await execute(plan(100, [1], ["null"]), null, quiet, (_arm, tl, run) => {
      for (const q of tl.probes) if (q.claim) run.contexts.get(q.id)!.ids = new Set(q.claim.support);
    });
    expect(check(hit.checks, "null arm scores zero").ok).toBe(false);
    const para = await execute(plan(100, [1], ["null"]), null, quiet, (_arm, tl) => {
      for (const q of tl.probes) if (q.family === "paraphrase") q.event.text = tl.items[q.needed[0]!]!.text;
    });
    expect(check(para.checks, "probes are answerable").ok).toBe(false);
  }, 120_000);

  it("turns red when a capped file is given the answer", async () => {
    const { ok, checks } = await execute(plan(1000, [1], ["single_fifo", "null"]), null, quiet, (arm, tl, run) => {
      if (arm !== "single_fifo") return;
      for (const p of tl.probes) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, ...p.needed]);
    });
    expect(ok).toBe(false);
    expect(check(checks, "arms are honest").ok).toBe(false);
  }, 120_000);

  it("turns red when probes go unscored, and when a file reaches into the future", async () => {
    const dropped = await execute(plan(1000, [1], ["single_tidy", "null"]), null, quiet, (arm, tl, run) => {
      if (arm !== "single_tidy") return;
      for (const p of tl.probes.filter((q) => q.id % 2)) run.contexts.delete(p.id);
    });
    expect(dropped.ok).toBe(false);
    expect(check(dropped.checks, "items run").ok).toBe(false);
    const future = await execute(plan(100, [1], ["single_uncapped", "null"]), null, quiet, (arm, tl, run) => {
      if (arm !== "single_uncapped") return;
      for (const p of tl.probes) run.contexts.get(p.id)!.ids = new Set([...run.contexts.get(p.id)!.ids, tl.items.length - 1]);
    });
    expect(future.ok).toBe(false);
    expect(check(future.checks, "arms are honest").ok).toBe(false);
  }, 120_000);

  it("turns red when a cell does not come back", async () => {
    const { ok, checks } = await execute(plan(100, [1, 2], ["single_fifo", "null"]), null, quiet, (_arm, tl) => {
      if (tl.seed === 2) throw new Error("planted failure");
    });
    expect(ok).toBe(false);
    expect(check(checks, "exit codes").ok).toBe(false);
    expect(check(checks, "bound").ok).toBe(false);
  }, 120_000);
});

describe("a sharded run", () => {
  const arms: Arm[] = ["mordant_prime", "single_tidy", "index_topics", "agents_md", "null"];
  const sizes = (seeds: number[]) => [100, 1000].map((size) => ({ size, seeds }));
  const whole: Plan = { arms, sizes: sizes([1, 2]), liveProbes: 24, curatedMax: 1000, jobs: 1 };
  /** What a run times or dates is not a result: the seconds, the cell times and the date. */
  const untimed = (file: string) => readFileSync(file, "utf8").replace(/"(seconds|ms)": ?[\d.]+/g, '"$1": 0').replace(/"date": "[^"]*"/, '"date": ""').replace(/ on \d{4}-\d\d-\d\d, \d+ s\./, " on a day, 0 s.");

  it("merges into the files one run writes, byte for byte, apart from its timings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "timeline-shards-"));
    try {
      const out = (name: string) => defaultOutputs(join(dir, name));
      expect((await execute(whole, out("whole"), quiet)).ok).toBe(true);
      const a = out("a"), b = out("b"), joined = out("joined");
      expect((await execute({ ...whole, sizes: sizes([1]) }, a, quiet)).ok).toBe(true);
      expect((await execute({ ...whole, sizes: sizes([2]) }, b, quiet)).ok).toBe(true);
      const merged = await merge(whole, [b.json, a.json], joined, quiet);
      expect(merged.ok).toBe(true);
      expect(check(merged.checks, "bound").detail).toMatch(/^\d+ of \d+ arm-cells ran$/);
      for (const key of ["json", "table", "chart"] as const) expect(untimed(joined[key]), key).toBe(untimed(out("whole")[key]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it("is red when a shard is missing, and refuses shards that share a seed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "timeline-shards-"));
    try {
      const one: Plan = { arms: ["null", "single_tidy"], sizes: [{ size: 100, seeds: [1] }], liveProbes: 24, curatedMax: 1000, jobs: 1 };
      const a = defaultOutputs(join(dir, "a"));
      await execute(one, a, quiet);
      const short = await merge({ ...one, sizes: [{ size: 100, seeds: [1, 2] }] }, [a.json], null, quiet);
      expect(short.ok).toBe(false);
      expect(check(short.checks, "bound").ok).toBe(false);
      await expect(merge(one, [a.json, a.json], null, quiet)).rejects.toThrow(/more than one file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("the committed results", () => {
  const committed = JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as Results;

  it("were made by a green run that ran every cell it was bound to", () => {
    expect(committed.checks.filter((c) => !c.ok)).toEqual([]);
    expect(committed.steps.every((s) => s.code === 0)).toBe(true);
    const run = committed.cells.filter((c) => !c.arm.includes("@"));
    expect(run.length).toBe(committed.bound.arms.length * committed.bound.sizes.reduce((n, s) => n + s.seeds.length, 0));
    expect(committed.made.command).toBe("npm run eval:timeline");
    expect(committed.bound.arms).toContain("null");
    expect(run.filter((c) => c.arm.startsWith("mordant")).every((c) => c.tallies.all.leak === 0)).toBe(true);
  });

  it("match the file arms made again in the first two seeds of every size (the first at 50,000)", async () => {
    const files: Arm[] = ["single_uncapped", "single_fifo", "single_tidy", "single_tidy_blind", "single_tidy_nopin", "index_topics", "index_topics_blind", "agents_md", "null"];
    for (const c of committed.cells.filter((x) => x.seed <= (x.size > 10_000 ? 1 : 2) && (files as string[]).includes(x.arm))) {
      const tl = timeline(c.seed, c.size);
      const arm = c.arm as Arm;
      const run = arm === "agents_md" ? runAgentsMd(tl) : arm === "null" ? runNull(tl) : arm.startsWith("index") ? await runIndex(arm as "index_topics", tl) : await runSingle(arm as "single_fifo", tl);
      expect(behaviourDiffs(score(arm, tl, run).tallies, c.tallies), `${arm} ${c.size}/${c.seed}`).toEqual([]);
    }
  }, 600_000);

  it("match the Mordant arms made again in one timeline", async () => {
    const [size, seed] = [1000, 1];
    const tl = timeline(seed, size);
    const ctx = await createContext({ config: loadConfig({}), inMemory: true });
    const both = await runMordant(ctx, tl);
    await ctx.db.close();
    for (const [arm, run] of [["mordant_prime", both.prime], ["mordant", both.full]] as const) {
      const c = committed.cells.find((x) => x.arm === arm && x.size === size && x.seed === seed)!;
      expect(behaviourDiffs(score(arm, tl, run).tallies, c.tallies), `${arm} ${size}/${seed}`).toEqual([]);
    }
  }, 300_000);

  it("are drawn by the committed table and chart, which are not stale", () => {
    expect(readFileSync(TABLE_FILE, "utf8")).toBe(markdown(committed));
    expect(readFileSync(CHART_FILE, "utf8"), "run npm run eval:timeline -- --charts-only").toBe(chart(committed));
  });
});
