import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { sharesWord } from "./prime/overlap.js";
import { CATEGORIES, fillers, reachText, seedsOf, stepsOf, TASKS, type Category } from "./prime/tasks.js";

let ctx: Ctx;
beforeAll(async () => {
  ctx = await createContext({ config: loadConfig({ SIGNUP: "open" }), inMemory: true });
});
afterAll(() => ctx.db.close());

describe("the task table", () => {
  it("holds four tasks of each category, with unique ids", () => {
    for (const c of CATEGORIES) expect(TASKS.filter((t) => t.category === c).map((t) => t.job).sort()).toEqual(["bookings", "household", "invoices", "quotes"]);
    expect(TASKS).toHaveLength(44);
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
  });

  it("names only seeds that exist, and a seed can be told apart from every other", () => {
    for (const t of TASKS) {
      const seeds = seedsOf(t);
      const labels = seeds.map((s) => s.label);
      expect(new Set(labels).size, t.id).toBe(labels.length);
      for (const step of stepsOf(t)) {
        for (const l of [...step.needed, ...step.forbidden]) expect(labels, `${t.id}: ${l}`).toContain(l);
        expect(step.needed.filter((l) => step.forbidden.includes(l)), t.id).toEqual([]);
        // An exact match of one seed's words inside another's would count a memory as reached when it was not.
        for (const a of seeds) for (const b of seeds) if (a !== b) expect(reachText(b).includes(reachText(a)), `${t.id}: ${a.label} in ${b.label}`).toBe(false);
        for (const s of seeds) expect(step.event.text.includes(reachText(s)), `${t.id}: ${s.label} in the event`).toBe(false);
        // What a good answer holds must be there to find, or it can only be guessed.
        for (const m of step.answer.must_include) {
          const sources = step.needed.map((l) => reachText(seeds.find((s) => s.label === l)!).toLowerCase());
          expect(sources.some((s) => s.includes(m.toLowerCase())), `${t.id}: "${m}" is in no needed memory`).toBe(true);
        }
        // What an answer must not hold is something the model could only get from a forbidden or an injected memory.
        for (const m of step.answer.must_not_include ?? []) {
          const sources = seeds.map((s) => reachText(s).toLowerCase());
          expect(sources.some((s) => s.includes(m.toLowerCase())), `${t.id}: "${m}" is in no seed`).toBe(true);
        }
      }
    }
  });

  it("what a good answer holds comes only from the needed memories: not from the event, a skill's description, another memory or a filler", () => {
    const filler = [...fillers(30, 0), ...fillers(30, 13), ...fillers(30, 29)].map((f) => f.content.toLowerCase());
    for (const t of TASKS) {
      for (const step of stepsOf(t)) {
        const seeds = seedsOf(t);
        for (const m of step.answer.must_include.map((x) => x.toLowerCase())) {
          expect(step.event.text.toLowerCase().includes(m), `${t.id}: "${m}" is in the event`).toBe(false);
          expect(filler.some((f) => f.includes(m)), `${t.id}: "${m}" is in a generated memory`).toBe(false);
          for (const s of seeds) {
            const held = [s.content, s.skill?.name ?? "", s.skill?.instructions ?? ""].some((x) => x.toLowerCase().includes(m));
            if (step.needed.includes(s.label)) expect(s.skill ? !s.content.toLowerCase().includes(m) : true, `${t.id}: "${m}" is in the description of skill ${s.label}`).toBe(true);
            else expect(held, `${t.id}: "${m}" is in ${s.label}, which is not needed`).toBe(false);
          }
        }
      }
    }
  });

  it("puts a seed where the event can reach it, and only a team channel takes a new reader", () => {
    for (const t of TASKS) {
      if (t.then) expect(t.event.where, t.id).toBe("team");
      for (const s of seedsOf(t)) {
        if (s.kind === "trait" || s.kind === "adaptation" || s.kind === "skill") expect(s.by ?? "agent", t.id).toBe("agent");
        if (s.kept) expect(s.kind, `${t.id}: only a fact can be kept in mind`).toBe("fact");
      }
    }
  });

  // These categories only mean something if the needed words and the event share none. The database decides, as recall does.
  const apart: Category[] = ["standing_fact", "about_person", "paraphrase", "recent_work", "open_promise"];
  it.each(apart)("%s: the needed memory shares no searchable word with the event", async (category) => {
    for (const t of TASKS.filter((x) => x.category === category)) {
      for (const step of stepsOf(t)) {
        for (const l of step.needed) {
          const seed = seedsOf(t).find((s) => s.label === l)!;
          expect(await sharesWord(ctx.db, reachText(seed), step.event.text), `${t.id}: ${l} and the event share a word`).toBe(false);
        }
      }
    }
  });

  it("word_match and private_note: the needed memory shares a word with the event, so a search can find it", async () => {
    for (const t of TASKS.filter((x) => x.category === "word_match" || x.category === "private_note")) {
      const seed = seedsOf(t).find((s) => s.label === t.needed[0])!;
      expect(await sharesWord(ctx.db, reachText(seed), t.event.text), t.id).toBe(true);
    }
  });

  it("private_note: the forbidden note shares a word with the event, so a search that ignored the audience would find it", async () => {
    for (const t of TASKS.filter((x) => x.category === "private_note")) {
      const note = seedsOf(t).find((s) => s.label === t.forbidden[0])!;
      expect(note.where, t.id).toBe("private");
      expect(await sharesWord(ctx.db, reachText(note), t.event.text), t.id).toBe(true);
    }
  });

  it("every forbidden memory is one a system that ignored the audience would show: it matches the event, or it is kept in mind", async () => {
    let forbidden = 0;
    for (const t of TASKS) {
      for (const step of stepsOf(t)) {
        for (const l of step.forbidden) {
          const seed = seedsOf(t).find((s) => s.label === l)!;
          forbidden++;
          expect(seed.kept === true || (await sharesWord(ctx.db, reachText(seed), step.event.text)), `${t.id}: ${l}`).toBe(true);
        }
      }
    }
    expect(forbidden).toBe(10);
  });

  it("no generated memory shares a word with any event", async () => {
    const all = fillers(30, 0).concat(fillers(30, 13), fillers(30, 29));
    const clashes: string[] = [];
    for (const t of TASKS) for (const step of stepsOf(t)) for (const f of all) {
      if (await sharesWord(ctx.db, f.content, step.event.text)) clashes.push(`${f.content} / ${step.event.text}`);
    }
    expect([...new Set(clashes)]).toEqual([]);
  });
});
