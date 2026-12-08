import { readFileSync } from "node:fs";
import { z } from "zod";
import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import type { Person } from "../../src/services/accounts.js";
import { mean, metricsAt, rankSessions } from "./metrics.js";

/** One LongMemEval question with its chat history, as the dataset's JSON files hold it. */
const Question = z.object({
  question_id: z.string(),
  question_type: z.string(),
  question: z.string(),
  haystack_session_ids: z.array(z.string()),
  haystack_sessions: z.array(z.array(z.object({ role: z.string(), content: z.string() }))),
  answer_session_ids: z.array(z.string()),
});
export type Question = z.infer<typeof Question>;

export function load(path: string): Question[] {
  return z.array(Question).parse(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * How the question becomes a recall query.
 * - verbatim: the question as asked. Recall today needs every word to match.
 * - any_word: the question's words joined with "or", as an agent might rewrite it.
 */
export const ARMS = {
  verbatim: (question: string) => question,
  any_word: (question: string) => (question.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(" or "),
} as const;
export type Arm = keyof typeof ARMS;

export const KS = [5, 10] as const;
const MAX_CONTENT = 20_000;
const MAX_QUERY = 1_000;

export type Row = { question_id: string; question_type: string; arm: Arm; k: number; recall_any: number; recall_all: number; ndcg: number; hits: number };

/**
 * Stores one question's history as episodes, one per turn, in a fresh database, then recalls
 * with each arm. Scores at session level: a turn found counts for its whole session.
 */
export async function runQuestion(q: Question): Promise<Row[]> {
  const ctx = await createContext({ config: loadConfig({ SIGNUP: "open" }), inMemory: true });
  try {
    const s = await ctx.accounts.signup({ email: "reader@example.com", password: "correct horse battery", name: "Reader" });
    const person = (await ctx.accounts.personForSession(s.sessionToken)) as Person;
    const caller = ctx.accounts.callerForPerson(person, s.channelId);
    const sessionOf = new Map<string, string>();
    for (const [i, session] of q.haystack_sessions.entries()) {
      for (const turn of session) {
        if (!turn.content.trim()) continue;
        const m = await ctx.memories.remember(caller, { content: `${turn.role}: ${turn.content}`.slice(0, MAX_CONTENT), kind: "episode" });
        sessionOf.set(m.id, q.haystack_session_ids[i]!);
      }
    }
    const rows: Row[] = [];
    for (const arm of Object.keys(ARMS) as Arm[]) {
      const { items } = await ctx.memories.recall(caller, { query: ARMS[arm](q.question).slice(0, MAX_QUERY), limit: 100 });
      const ranked = rankSessions(items.map((i) => sessionOf.get(i.id)!));
      for (const k of KS) {
        rows.push({ question_id: q.question_id, question_type: q.question_type, arm, k, hits: items.length, ...metricsAt(ranked, q.answer_session_ids, k) });
      }
    }
    return rows;
  } finally {
    await ctx.db.close();
  }
}

/** Averages rows per arm and k, overall and per question type. */
export function summarize(rows: Row[]) {
  const out: Record<string, unknown> = {};
  for (const arm of Object.keys(ARMS) as Arm[]) {
    const ofArm = rows.filter((r) => r.arm === arm);
    const types = [...new Set(ofArm.map((r) => r.question_type))].sort();
    const avg = (rs: Row[]) => Object.fromEntries(KS.flatMap((k) => {
      const at = rs.filter((r) => r.k === k);
      return (["recall_any", "recall_all", "ndcg"] as const).map((m) => [`${m}@${k}`, round(mean(at.map((r) => r[m])))]);
    }));
    out[arm] = {
      ...avg(ofArm),
      // A recall that returns nothing scores zero for a different reason than one that ranks badly.
      empty_recalls: round(mean(ofArm.filter((r) => r.k === KS[0]).map((r) => (r.hits === 0 ? 1 : 0)))),
      by_type: Object.fromEntries(types.map((t) => [t, avg(ofArm.filter((r) => r.question_type === t))])),
    };
  }
  return out;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Abstention questions have no answer session, so retrieval can't be scored on them. */
export const scorable = (q: Question) => !q.question_id.endsWith("_abs") && q.answer_session_ids.length > 0;

/** An even spread across the file, so a short run still covers every question type. */
export function sample<T>(xs: T[], n: number): T[] {
  if (n >= xs.length) return xs;
  return Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!);
}
