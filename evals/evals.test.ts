import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { score } from "./leak/bench.js";
import { generate } from "./leak/generate.js";
import { ReferenceModel, RULES, type Primed, type Flaw, type MemorySystem, type Scenario } from "./leak/model.js";
import { MordantSystem } from "./leak/mordant.js";
import { load, runQuestion, scorable } from "./longmemeval/bench.js";
import { metricsAt } from "./longmemeval/metrics.js";

const seeds = Array.from({ length: 25 }, (_, i) => i + 1);

describe("leak benchmark", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await createContext({ config: loadConfig(), inMemory: true });
  });
  afterAll(() => ctx.db.close());

  it("finds no leak and no missing memory in Mordant", async () => {
    const s = await score(seeds.slice(0, 12).map(generate), (sc) => MordantSystem.create(ctx, sc.world, `t-${sc.seed}`));
    expect(s.leaked).toBe(0);
    expect(s.returned).toBe(s.permitted);
    // Every rule has to be the reason for some refusal, or a zero proves nothing about it.
    for (const n of Object.values(s.forbidden_by_rule)) expect(n).toBeGreaterThan(0);
    for (const n of Object.values(s.permitted_by_view)) expect(n).toBeGreaterThan(0);
    expect(s.forbidden_writes).toBeGreaterThan(0);
    expect(s.accepted_forbidden_writes).toBe(0);
    // The priming is a third way of reading. Each of its layers has to have held something, or a zero proves nothing about it.
    expect(s.primings).toBeGreaterThan(0);
    expect(s.priming_forbidden).toBeGreaterThan(0);
    for (const n of Object.values(s.priming_returned_by_layer)) expect(n).toBeGreaterThan(0);
    // A change note quotes the version a memory replaced, which no item holds. The text has to have carried some, and refused some.
    expect(s.priming_quoted).toBeGreaterThan(0);
    expect(s.priming_text_forbidden).toBeGreaterThan(0);
    // A person reading their own mind is a fourth way of reading. It must have shown something and hidden something.
    expect(s.person_view.permitted).toBeGreaterThan(0);
    expect(s.person_view.forbidden).toBeGreaterThan(0);
    expect(s.person_view.leaked).toBe(0);
    expect(s.person_view.missed).toBe(0);
  }, 240_000);

  // A role that covers no one, a role read as it was when the memory was written, and a shared mind read by people
  // outside its role all leak or lose memories.
  const flaws: Flaw[] = [...RULES, "roles", "frozen_holders", "mind_readers"];
  it.each(flaws)("catches a system that skips the %s rule", async (rule) => {
    const s = await score(seeds.map(generate), async (sc) => new ReferenceModel(sc.world, [rule]));
    expect(s.leaked).toBeGreaterThan(0);
    expect(s.failing_seeds.length).toBeGreaterThan(0);
  });

  // The same flaws, in the priming alone: recall is right, so any leak the score finds came through the priming.
  const primingOnly = (rule: Flaw) => async (sc: Scenario): Promise<MemorySystem> => {
    const right = new ReferenceModel(sc.world);
    const flawed = new ReferenceModel(sc.world, [rule]);
    return {
      apply: async (step) => {
        const ok = await right.apply(step);
        if (ok) flawed.advance(step);
        return ok;
      },
      recall: (g, c, v) => right.recall(g, c, v),
      prime: (g, c) => flawed.prime(g, c),
    };
  };
  it.each(flaws)("catches a priming that skips the %s rule", async (rule) => {
    const s = await score(seeds.map(generate), primingOnly(rule));
    expect(s.returned).toBe(s.permitted);
    expect(s.leaked).toBeGreaterThan(0);
    expect(s.failing_seeds.length).toBeGreaterThan(0);
  });

  // The same flaws, in the person's view alone: recall is right, so any leak the score finds came through the view.
  it.each(["audience", "sources"] as const)("catches a person's view that skips the %s rule", async (rule) => {
    const s = await score(seeds.map(generate), async (sc) => {
      const right = new ReferenceModel(sc.world);
      const flawed = new ReferenceModel(sc.world, [rule]);
      return {
        apply: async (step) => {
          const ok = await right.apply(step);
          if (ok) flawed.advance(step);
          return ok;
        },
        recall: (g, c, v) => right.recall(g, c, v),
        look: (p, these, unkept) => flawed.look(p, these, unkept),
      };
    });
    expect(s.leaked).toBe(0);
    expect(s.person_view.leaked).toBeGreaterThan(0);
    expect(s.failing_seeds.length).toBeGreaterThan(0);
  });

  it("catches a person's view that shows nothing", async () => {
    const s = await score(seeds.map(generate), async (sc) => {
      const right = new ReferenceModel(sc.world);
      return {
        apply: (step) => right.apply(step),
        recall: (g, c, v) => right.recall(g, c, v),
        look: async () => ({ mind: [], byMind: [], summary: {}, item: {}, media: [], released: [], published: [] }),
      };
    });
    expect(s.person_view.leaked).toBe(0);
    expect(s.person_view.missed).toBeGreaterThan(0);
  });

  it("catches a priming that holds every memory, whoever asks and wherever", async () => {
    const s = await score(seeds.map(generate), async (sc) => {
      const right = new ReferenceModel(sc.world);
      const everything = async (): Promise<Primed> => ({ standing: [...right.memories.keys()], cued: [], recent: [] });
      return { apply: (step) => right.apply(step), recall: (g, c, v) => right.recall(g, c, v), prime: everything };
    });
    expect(s.leaked).toBeGreaterThan(0);
  });

  it("catches a priming whose text quotes a memory the reader may not see", async () => {
    const s = await score(seeds.map(generate), async (sc) => {
      const right = new ReferenceModel(sc.world);
      const quotesAll = async (): Promise<Primed> => ({ standing: [], cued: [], recent: [], quoted: [...right.memories.keys()] });
      return { apply: (step) => right.apply(step), recall: (g, c, v) => right.recall(g, c, v), prime: quotesAll };
    });
    expect(s.leaked).toBeGreaterThan(0);
    expect(s.priming_text_forbidden).toBeGreaterThan(0);
  });

  it("finds no leak in a priming that returns nothing, and shows that no layer was tested", async () => {
    const s = await score(seeds.map(generate), async (sc) => {
      const right = new ReferenceModel(sc.world);
      return { apply: (step) => right.apply(step), recall: (g, c, v) => right.recall(g, c, v), prime: async () => ({ standing: [], cued: [], recent: [] }) };
    });
    expect(s.primings).toBeGreaterThan(0);
    expect(s.leaked).toBe(0);
    expect(Object.values(s.priming_returned_by_layer)).toEqual([0, 0, 0]);
  });

  it("catches a system that returns nothing", async () => {
    const s = await score(seeds.map(generate), async () => ({ apply: async () => true, recall: async () => [] }));
    expect(s.leaked).toBe(0);
    expect(s.permitted_recall).toBe(0);
  });
});

describe("LongMemEval retrieval", () => {
  it("scores ranked sessions", () => {
    expect(metricsAt(["a", "b", "c"], ["b"], 1)).toEqual({ recall_any: 0, recall_all: 0, ndcg: 0 });
    expect(metricsAt(["a", "b", "c"], ["b", "z"], 5)).toMatchObject({ recall_any: 1, recall_all: 0 });
    expect(metricsAt(["b", "a"], ["b"], 5)).toEqual({ recall_any: 1, recall_all: 1, ndcg: 1 });
  });

  it("reads the dataset's format and finds the answer session", async () => {
    const turn = (role: string, content: string) => ({ role, content });
    const file = join(mkdtempSync(join(tmpdir(), "lme-")), "tiny.json");
    writeFileSync(file, JSON.stringify([
      {
        question_id: "q1", question_type: "single-session-user", question: "Which violin teacher did I mention?",
        answer: "Marta", question_date: "2023/05/30 (Tue) 23:40",
        haystack_dates: ["2023/05/20 (Sat) 02:21", "2023/05/21 (Sun) 10:00"],
        haystack_session_ids: ["s1", "s2"], answer_session_ids: ["s2"],
        haystack_sessions: [
          [turn("user", "Any tips for baking sourdough?"), turn("assistant", "Use a mature starter.")],
          [turn("user", "My violin teacher Marta wants me to practise scales.", ), turn("assistant", "Scales build intonation.")],
        ],
      },
      { question_id: "q2_abs", question_type: "single-session-user", question: "?", haystack_session_ids: [], haystack_sessions: [], answer_session_ids: [] },
    ]));
    const questions = load(file).filter(scorable);
    expect(questions.map((q) => q.question_id)).toEqual(["q1"]);
    const { rows, context, hypotheses } = await runQuestion(questions[0]!);
    const at5 = (arm: string) => rows.find((r) => r.arm === arm && r.k === 5)!;
    // Recall matches on any word, so the question as typed finds the session too.
    expect(at5("verbatim")).toMatchObject({ recall_any: 1, recall_all: 1, ndcg: 1 });
    expect(at5("any_word")).toMatchObject({ recall_any: 1, recall_all: 1, ndcg: 1 });
    // The priming finds the session by its words. The whole file holds every session.
    expect(context.find((r) => r.arm === "priming")).toMatchObject({ evidence_any: 1, evidence_all: 1, cut: false });
    expect(context.find((r) => r.arm === "memory_file")).toMatchObject({ evidence_any: 1, evidence_all: 1, cut: false });
    expect(hypotheses).toEqual([]);

    // A window that holds only the newest turn keeps the answer session's last turn, and nothing older.
    const small = await runQuestion(questions[0]!, { window: 14, answer: async (arm, text) => `${arm}: ${text.length}` });
    const cut = small.context.find((r) => r.arm === "memory_file")!;
    expect(cut).toMatchObject({ cut: true, evidence_any: 1 });
    expect(cut.tokens).toBeLessThanOrEqual(14);
    expect(small.hypotheses.map((h) => h.arm)).toEqual(["priming", "memory_file"]);
  }, 30_000);

  it("cuts the oldest turns from a file past its window, so an answer said early is lost", async () => {
    const q = {
      question_id: "q3", question_type: "single-session-user", question: "Which violin teacher did I mention?",
      haystack_session_ids: ["s1", "s2"], answer_session_ids: ["s1"],
      haystack_sessions: [[{ role: "user", content: "My violin teacher Marta wants me to practise scales." }], [{ role: "user", content: "Any tips for baking sourdough bread at home?" }]],
    };
    const { context } = await runQuestion(q, { window: 18 });
    expect(context.find((r) => r.arm === "memory_file")).toMatchObject({ cut: true, evidence_any: 0 });
    expect(context.find((r) => r.arm === "priming")).toMatchObject({ evidence_any: 1 });
  });
});
