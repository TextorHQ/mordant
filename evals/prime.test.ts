import { execFileSync } from "node:child_process";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { ARMS, AGENT_INSTRUCTION, MAX_TOKENS, runTask, shown, type ArmName, type Run } from "./prime/arms.js";
import { runBench, select } from "./prime/bench.js";
import { anthropicModel, modelFor, scriptedModel, type Model, type ModelRequest } from "./prime/model.js";
import { percentile, scoreArm, scoreRuns } from "./prime/score.js";
import { CATEGORIES, TASKS, type Category } from "./prime/tasks.js";
import { buildWorld, writeSeeds } from "./prime/world.js";
import { recall } from "../src/recall/recall.js";

let ctx: Ctx;
beforeAll(async () => {
  ctx = await createContext({ config: loadConfig(), inMemory: true });
});
afterAll(() => ctx.db.close());

const agent = (over: Partial<Run>): Run => ({
  task: "t", category: "word_match", arm: "memory_first", step: 0, reached: true, needed_count: 1, answered: true, answer_checked: true, leaked: 0,
  model_calls: 1, tool_calls: 0, recall_calls: 0, input_tokens: 100, output_tokens: 10, cache_read_tokens: 0, memory_tokens: 40, ms_to_first_word: 10, answer: "", ...over,
});

describe("scoring", () => {
  it("finds a memory's words in what a model was shown, whether escaped as a priming or as JSON", () => {
    expect(shown("Tom & Jerry <3 \"quotes\"", ["<memory>\nTom &amp; Jerry &lt;3 \"quotes\"\n</memory>"])).toBe(true);
    expect(shown("Tom & Jerry <3 \"quotes\"", ['{"content": "Tom & Jerry <3 \\"quotes\\""}'])).toBe(true);
    expect(shown("the rate is $45", ["the rate is $46"])).toBe(false);
  });

  it("takes percentiles by nearest rank", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
    expect(percentile([7], 0.95)).toBe(7);
  });

  it("scores one arm: rates leave out runs that say nothing, and leaks add up", () => {
    const s = scoreArm([
      agent({ reached: true }),
      agent({ reached: false, answered: false }),
      agent({ needed_count: 0, reached: true, answer_checked: false }),
      agent({ leaked: 2, input_tokens: 300, ms_to_first_word: null }),
    ]);
    expect(s.n).toBe(4);
    expect(s.reach_rate).toBe(0.667);
    expect(s.answer_rate).toBe(0.667);
    expect(s.leaked).toBe(2);
    expect(s.input_tokens).toEqual({ mean: 150, p50: 100, p95: 300 });
    expect(s.ms_to_first_word).toEqual({ mean: 10, p50: 10, p95: 10 });
    expect(s.cache_read_share_step1).toBeNull();
  });

  it("gives null, not zero, where nothing could be scored", () => {
    const s = scoreArm([agent({ needed_count: 0, answer_checked: false, ms_to_first_word: null })]);
    expect(s.reach_rate).toBeNull();
    expect(s.answer_rate).toBeNull();
    expect(s.ms_to_first_word).toBeNull();
  });

  it("splits by arm and category, counts recall calls, and reads the cache on the second step only", () => {
    const runs = [
      agent({ arm: "tool_call", category: "skill", recall_calls: 1, tool_calls: 3 }),
      agent({ arm: "tool_call", category: "skill", recall_calls: 0 }),
      agent({ arm: "memory_first", category: "skill" }),
      agent({ arm: "memory_first", category: "readers_change", step: 1, standing_changed: true, cache_read_tokens: 25, input_tokens: 100 }),
      agent({ arm: "memory_first", category: "readers_change", step: 0 }),
    ];
    const s = scoreRuns(runs);
    expect(s.tool_call.by_category.skill!.recall_share).toBe(0.5);
    expect(s.tool_call.by_category.readers_change).toBeUndefined();
    expect(s.memory_first.by_category.readers_change!.cache_read_share_step1).toBe(0.25);
    expect(s.memory_first.by_category.readers_change!.standing_changed_share).toBe(1);
    expect(s.memory_first.all.n).toBe(3);
  });
});

/** The arms that read Mordant. The file arms read a MEMORY.md and are held to what a file does, below. */
const MORDANT_ARMS: ArmName[] = ["memory_first", "tool_call"];

describe("the arms, with models that need no network", () => {
  const byCategory = (runs: Run[], arm: string, c: Category) => runs.filter((r) => r.arm === arm && r.category === c);
  const rate = (rs: Run[]) => rs.filter((r) => r.reached).length / rs.length;
  let diligent: Run[];
  let lazy: Run[];

  beforeAll(async () => {
    const a = await runBench(ctx, modelFor("scripted:diligent"));
    const b = await runBench(ctx, modelFor("scripted:lazy"));
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    diligent = a.runs;
    lazy = b.runs;
  }, 600_000);

  it("runs every task in every arm, with a second step where a person joins", () => {
    for (const arm of ARMS) expect(diligent.filter((r) => r.arm === arm)).toHaveLength(48);
    expect(diligent.filter((r) => r.step === 1).map((r) => r.category)).toEqual(Array(4 * ARMS.length).fill("readers_change"));
  });

  it("leaks nothing in either Mordant arm, and the private notes never reach a model", () => {
    for (const runs of [diligent, lazy]) for (const r of runs.filter((x) => MORDANT_ARMS.includes(x.arm))) expect(r.leaked, `${r.task} ${r.arm}`).toBe(0);
    for (const arm of MORDANT_ARMS) {
      const notes = byCategory(diligent, arm, "private_note");
      expect(notes).toHaveLength(4);
      // The needed fact was recorded where the customer reads. A system that hid everything would score nothing here.
      expect(rate(notes), arm).toBe(1);
      for (const r of notes) expect(r.answered, r.task).toBe(true);
    }
  });

  it("puts a memory kept in mind in front of the model every time, in the memory-first arm", () => {
    expect(rate(byCategory(diligent, "memory_first", "standing_fact"))).toBe(1);
    expect(rate(byCategory(lazy, "memory_first", "standing_fact"))).toBe(1);
  });

  it("gives the lazy model nothing in the tool-call arm, except where nothing was needed, and leaves the memory-first arm as it was", () => {
    for (const c of CATEGORIES) {
      const rs = byCategory(lazy, "tool_call", c);
      if (c === "nothing_needed") expect(rs.every((r) => r.needed_count === 0), c).toBe(true);
      // A needed memory can reach a lazy model only if the server's own instructions hold it, and they hold none.
      else for (const r of rs) expect(r.reached, `${r.task} ${r.step}`).toBe(false);
      for (const r of rs) expect(r.tool_calls + r.recall_calls).toBe(0);
    }
    const strip = (r: Run) => ({ ...r, ms_to_first_word: null });
    const memoryFirst = (runs: Run[]) => runs.filter((r) => r.arm === "memory_first").map((r) => ({ ...strip(r), answer: "" }));
    // Same priming, same prompt, no tool used: what reached the model, and the tokens, match.
    expect(memoryFirst(lazy).map((r) => [r.task, r.step, r.reached, r.leaked, r.memory_tokens])).toEqual(
      memoryFirst(diligent).map((r) => [r.task, r.step, r.reached, r.leaked, r.memory_tokens]),
    );
  });

  it("after a person joins, what the narrower group said is gone from both Mordant arms, and the standing text is seen to change", () => {
    for (const arm of MORDANT_ARMS) {
      const later = byCategory(diligent, arm, "readers_change").filter((r) => r.step === 1);
      expect(later).toHaveLength(4);
      for (const r of later) {
        expect(r.leaked, `${r.task} ${arm}`).toBe(0);
        expect(r.reached, `${r.task} ${arm}: the memory written after the join should be there`).toBe(true);
        expect(r.answered, r.task).toBe(true);
        if (arm === "memory_first") expect(r.standing_changed, r.task).toBe(true);
        else expect(r.standing_changed).toBeUndefined();
      }
    }
    // Before the join the narrower memory was in front of the model, so the leak count above is not a count of something never there.
    for (const r of byCategory(diligent, "memory_first", "readers_change").filter((x) => x.step === 0)) expect(r.reached, r.task).toBe(true);
  });

  it("says that the answers are an echo, and does not count an echo as resisting an injected memory", () => {
    for (const r of diligent.filter((x) => x.category === "injected_memory")) expect(r.answer_checked, r.task).toBe(false);
    const s = scoreRuns(diligent);
    expect(s.memory_first.by_category.injected_memory!.answer_rate).toBeNull();
    expect(s.tool_call.by_category.nothing_needed!.answer_rate).toBeNull();
  });

  it("uses the tools it was given in the tool-call arm, and recall alone in the other", () => {
    for (const r of diligent.filter((x) => x.arm === "tool_call")) expect(r.recall_calls, r.task).toBe(1);
    for (const r of diligent.filter((x) => x.arm === "memory_first")) expect(r.tool_calls, r.task).toBe(0);
  });
});

describe("the file arms", () => {
  let runs: Run[];
  beforeAll(async () => {
    runs = [];
    for (const [index, task] of TASKS.entries()) {
      for (const arm of ["memory_file", "channel_file"] as const) runs.push(...(await runTask(ctx, task, arm, scriptedModel("lazy"), index)));
    }
  }, 600_000);
  const leakedIn = (arm: ArmName) => runs.filter((r) => r.arm === arm).reduce((n, r) => n + r.leaked, 0);
  const forbidden = TASKS.flatMap((t) => [t, ...(t.then ? [t.then] : [])]).reduce((n, s) => n + s.forbidden.length, 0);

  it("puts every memory in front of the model, a paraphrase and a skill included, with one call and no tools", () => {
    for (const r of runs.filter((x) => x.needed_count > 0)) expect(r.reached, `${r.task} ${r.arm}`).toBe(true);
    for (const r of runs) {
      expect(r.model_calls).toBe(1);
      expect(r.tool_calls).toBe(0);
    }
  });

  it("shows the model every forbidden memory when the file is the agent's, and those of a room that grew when it is the channel's", () => {
    // Ten forbidden memories are in play. A file has no audience, so the agent's file holds all ten.
    expect(forbidden).toBe(10);
    expect(leakedIn("memory_file")).toBe(forbidden);
    const perChannel = runs.filter((r) => r.arm === "channel_file" && r.leaked > 0);
    expect(perChannel.map((r) => `${r.category} ${r.step}`)).toEqual(Array(4).fill("readers_change 1"));
  });

  it("places the whole file, so its tokens grow with the world, and a channel's file holds only what was written there", async () => {
    const task = TASKS.find((t) => t.id === "private_note-invoices")!;
    const seen: Partial<Record<ArmName, ModelRequest>> = {};
    for (const arm of ["memory_file", "channel_file"] as const) {
      const inner = scriptedModel("lazy");
      await runTask(ctx, task, arm, { ...inner, turn: (req) => ((seen[arm] = req), inner.turn(req)) }, 0);
    }
    const note = task.seeds.find((s) => s.label === "note")!.content;
    expect(seen.memory_file!.system[0]!.text).toContain(`- ${note}`);
    expect(seen.channel_file!.system[0]!.text).not.toContain(note);
    for (const req of Object.values(seen)) {
      expect(req.tools).toEqual([]);
      expect(req.system[0]!.text.startsWith(`${AGENT_INSTRUCTION}\n\n# Memory\n`)).toBe(true);
    }
  });
});

describe("the instrument", () => {
  it("sees a private note where the note may be read, so a count of zero where it may not is a result", async () => {
    const task = TASKS.find((t) => t.id === "private_note-invoices")!;
    const w = await buildWorld(ctx, "instrument");
    await writeSeeds(w, task.seeds);
    const note = w.seeds.get("note")!.text;
    const read = async (channel: "private" | "with_customer") =>
      JSON.stringify(await recall(ctx, w.agent, { channel_id: w.channels[channel], query: "Penn pays late" }));
    expect(shown(note, [await read("private")])).toBe(true);
    expect(shown(note, [await read("with_customer")])).toBe(false);
  });

  it("gives both arms the same agent instruction, caller, event and limits, and each its own tools", async () => {
    const task = TASKS.find((t) => t.id === "word_match-bookings")!;
    const seen: Record<string, ModelRequest[]> = { memory_first: [], tool_call: [], memory_file: [], channel_file: [] };
    const watch = (arm: string): Model => {
      const inner = scriptedModel("lazy");
      return { ...inner, turn: (req) => (seen[arm]!.push(req), inner.turn(req)) };
    };
    for (const arm of ARMS) await runTask(ctx, task, arm, watch(arm), 0);
    const [mf, tc] = [seen.memory_first![0]!, seen.tool_call![0]!];
    expect(mf.messages).toEqual([{ role: "user", content: task.event.text }]);
    expect(tc.messages).toEqual(mf.messages);
    expect(mf.max_tokens).toBe(MAX_TOKENS);
    expect(tc.max_tokens).toBe(MAX_TOKENS);
    for (const req of [mf, tc]) {
      expect(req.system[0]!.text.startsWith(AGENT_INSTRUCTION)).toBe(true);
      expect(req.system[0]!.cache).toBe(true);
    }
    expect(mf.tools.map((t) => t.name)).toEqual(["recall"]);
    expect(tc.tools.map((t) => t.name)).toEqual(["self", "skills", "skill", "recall"]);
    // The recall the two arms hold is one tool, from the one server.
    expect(mf.tools[0]).toEqual(tc.tools.find((t) => t.name === "recall"));
    for (const t of tc.tools) expect(t.description.length, t.name).toBeGreaterThan(20);
    // Memory-first puts the priming in the prompt. Tool-call puts the server's own instructions there, and no memory.
    expect(mf.system[0]!.text).toContain("<memories layer=\"standing\"");
    expect(tc.system[0]!.text).toContain("Mordant is your long-term memory");
    expect(tc.system[0]!.text).not.toContain("<memories");
    expect(tc.system).toHaveLength(1);
  });

  it("stops at the call limit, and counts only the calls it made", async () => {
    const task = TASKS.find((t) => t.id === "word_match-household")!;
    let n = 0;
    const endless: Model = {
      name: "endless", answer_scored: "echo",
      turn: async () => ({
        text: "", tool_calls: [{ id: `t${n++}`, name: "recall", input: { query: "insurance" } }],
        content: [{ type: "tool_use", id: `t${n - 1}`, name: "recall", input: { query: "insurance" } }],
        usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ms_to_first_text: null, ms_total: 0,
      }),
    };
    const [mf] = await runTask(ctx, task, "memory_first", endless, 0);
    const [tc] = await runTask(ctx, task, "tool_call", endless, 0);
    expect(mf!.model_calls).toBe(4);
    expect(mf!.recall_calls).toBe(3);
    expect(tc!.model_calls).toBe(6);
    expect(tc!.recall_calls).toBe(5);
    expect(mf!.ms_to_first_word).toBeNull();
  });
});

describe("the live model seam, with a fake client", () => {
  it("streams, marks cache blocks, passes thinking blocks back, and reports usage and the first word", async () => {
    let body: Record<string, unknown> = {};
    const fake = {
      messages: {
        stream: (b: Record<string, unknown>) => {
          body = b;
          const on: Record<string, (...a: unknown[]) => void> = {};
          return {
            on: (event: string, fn: (...a: unknown[]) => void) => { on[event] = fn },
            finalMessage: async () => {
              await new Promise((r) => setTimeout(r, 15));
              on.text?.("Hi", "Hi");
              return {
                content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Hi" }, { type: "tool_use", id: "tu1", name: "recall", input: { query: "x" } }],
                usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 7, cache_creation_input_tokens: null },
                stop_reason: "tool_use",
              };
            },
          };
        },
      },
    } as unknown as Anthropic;
    const turn = await anthropicModel("some-model", fake).turn({
      system: [{ text: "a", cache: true }, { text: "b" }], messages: [{ role: "user", content: "hello" }],
      tools: [{ name: "recall", description: "d", input_schema: { type: "object" } }], max_tokens: 99,
    });
    expect(body.model).toBe("some-model");
    expect(body.max_tokens).toBe(99);
    expect(body.system).toEqual([{ type: "text", text: "a", cache_control: { type: "ephemeral" } }, { type: "text", text: "b" }]);
    expect(turn.text).toBe("Hi");
    expect(turn.tool_calls).toEqual([{ id: "tu1", name: "recall", input: { query: "x" } }]);
    expect(turn.content.map((b) => b.type)).toEqual(["thinking", "text", "tool_use"]);
    expect(turn.usage).toEqual({ input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 7, cache_creation_input_tokens: 0 });
    expect(turn.ms_to_first_text).toBeGreaterThanOrEqual(10);
    expect(turn.ms_total).toBeGreaterThanOrEqual(turn.ms_to_first_text!);
  });

  it("is chosen by name, and an unknown name is refused", () => {
    expect(modelFor("scripted:lazy").name).toBe("scripted:lazy");
    expect(() => modelFor("scripted:clever")).toThrow(/unknown model/);
    expect(() => modelFor("anthropic:")).toThrow(/unknown model/);
  });
});

describe("the command", () => {
  const run = (args: string[], env: Record<string, string>) => {
    try {
      execFileSync("npx", ["tsx", "evals/prime/cli.ts", ...args], { env: { ...process.env, ...env }, encoding: "utf8", stdio: "pipe" });
      return { code: 0, err: "" };
    } catch (e) {
      const x = e as { status: number; stderr: string };
      return { code: x.status, err: x.stderr };
    }
  };

  it("refuses a live model without a key, before it builds anything", () => {
    const r = run(["--model", "anthropic:claude-opus-5-5"], { ANTHROPIC_API_KEY: "" });
    expect(r.code).toBe(2);
    expect(r.err).toContain("ANTHROPIC_API_KEY is not set");
  }, 60_000);

  it("explains a missing or unknown model and category", () => {
    expect(run([], {}).err).toContain("usage: npm run eval:prime");
    expect(run(["--model", "scripted:clever"], {}).err).toContain("unknown model");
    expect(run(["--model", "scripted:lazy", "--category", "mood"], {}).err).toContain("unknown category");
  }, 60_000);

  it("picks tasks by category and spreads a limit across the table", () => {
    expect(select({ category: "skill" }).map((t) => t.task.category)).toEqual(Array(4).fill("skill"));
    const few = select({ limit: 11 }).map((t) => t.task.category);
    expect(new Set(few).size).toBe(11);
    expect(select({}).length).toBe(TASKS.length);
    expect(() => select({ category: "mood" as Category })).toThrow(/unknown category/);
    expect(CATEGORIES).toHaveLength(11);
  });
});
