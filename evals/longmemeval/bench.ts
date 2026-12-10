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
  answer: z.union([z.string(), z.number()]).optional(),
  question_date: z.string().optional(),
});
export type Question = z.infer<typeof Question>;

export function load(path: string): Question[] {
  return z.array(Question).parse(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * How the question becomes a recall query.
 * - verbatim: the question as asked. Recall matches on any of its words.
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
 * What a model would have in front of it, by two ways of giving it memory:
 * - priming: Mordant's priming for an agent, with the question as the event and the default budgets.
 * - memory_file: the whole history as a MEMORY.md, one line per turn, in the order said. When it is larger than the
 *   window, the harness keeps the newest turns that fit and drops the oldest.
 */
export const CONTEXT_ARMS = ["priming", "memory_file"] as const;
export type ContextArm = (typeof CONTEXT_ARMS)[number];
/** The context window the file must fit in, in tokens (characters / 4). */
export const WINDOW = 200_000;

export type ContextRow = {
  question_id: string; question_type: string; arm: ContextArm;
  /** At least one answer session, and every answer session, has a turn in the context. */
  evidence_any: number; evidence_all: number;
  /** Tokens of memory placed. */
  tokens: number;
  /** The file was larger than the window and lost its oldest turns. Always false for the priming. */
  cut: boolean;
};

/** Writes a model's answer for one question from one arm's context. Only a live run passes one. */
export type Answerer = (arm: ContextArm, context: string, q: Question) => Promise<string>;
export type Hypothesis = { arm: ContextArm; question_id: string; hypothesis: string };

const tokens = (s: string) => Math.ceil(s.length / 4);

/** The newest lines of a file that fit in the window, under its heading. */
function fileFor(lines: string[], window: number): { text: string; kept: number } {
  let used = tokens("# Memory\n\n");
  let kept = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = tokens(lines[i]! + "\n");
    if (used + t > window) break;
    used += t;
    kept++;
  }
  return { text: ["# Memory", "", ...lines.slice(lines.length - kept)].join("\n"), kept };
}

/**
 * Stores one question's history as episodes, one per turn, in a fresh database, then recalls
 * with each arm. Scores at session level: a turn found counts for its whole session.
 */
export async function runQuestion(
  q: Question, o: { window?: number; answer?: Answerer } = {},
): Promise<{ rows: Row[]; context: ContextRow[]; hypotheses: Hypothesis[] }> {
  const ctx = await createContext({ config: loadConfig({ SIGNUP: "open" }), inMemory: true });
  try {
    const s = await ctx.accounts.signup({ email: "reader@example.com", password: "correct horse battery", name: "Reader" });
    const person = (await ctx.accounts.personForSession(s.sessionToken)) as Person;
    const caller = ctx.accounts.callerForPerson(person, s.channelId);
    const sessionOf = new Map<string, string>();
    /** The file: one line per turn stored, and the session each line came from. */
    const lines: { text: string; session: string }[] = [];
    for (const [i, session] of q.haystack_sessions.entries()) {
      for (const turn of session) {
        if (!turn.content.trim()) continue;
        const content = `${turn.role}: ${turn.content}`.slice(0, MAX_CONTENT);
        const m = await ctx.memories.remember(caller, { content, kind: "episode" });
        sessionOf.set(m.id, q.haystack_session_ids[i]!);
        lines.push({ text: `- ${content.replace(/\n+/g, " ")}`, session: q.haystack_session_ids[i]! });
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

    // An agent of the person, which is what a priming is for.
    const agentId = await ctx.accounts.createPrincipal(person, { kind: "agent", displayName: "Agent" });
    const grant = await ctx.accounts.issueGrant(person, { agentId, details: { actions: ["recall"], max_classification: "confidential" } });
    const agent = { ...(await ctx.accounts.callerForAgentToken(grant.token))!, defaultChannelId: s.channelId };
    const priming = await ctx.memories.prime(agent, { channel_id: s.channelId, event: { text: q.question.slice(0, MAX_QUERY) } });
    const items = [...(priming.standing.unchanged ? [] : priming.standing.items), ...priming.cued.items, ...priming.recent.items];
    const primingText = [priming.standing.unchanged ? "" : priming.standing.text, priming.cued.text, priming.recent.text].filter(Boolean).join("\n\n");
    const file = fileFor(lines.map((l) => l.text), o.window ?? WINDOW);
    const inContext: Record<ContextArm, { sessions: Set<string>; text: string; cut: boolean }> = {
      priming: { sessions: new Set(items.map((i) => sessionOf.get(i.id)!)), text: primingText, cut: false },
      memory_file: { sessions: new Set(lines.slice(lines.length - file.kept).map((l) => l.session)), text: file.text, cut: file.kept < lines.length },
    };
    const context: ContextRow[] = [];
    const hypotheses: Hypothesis[] = [];
    for (const arm of CONTEXT_ARMS) {
      const c = inContext[arm];
      const found = q.answer_session_ids.filter((id) => c.sessions.has(id)).length;
      context.push({
        question_id: q.question_id, question_type: q.question_type, arm,
        evidence_any: found > 0 ? 1 : 0, evidence_all: found === q.answer_session_ids.length ? 1 : 0, tokens: tokens(c.text), cut: c.cut,
      });
      if (o.answer) hypotheses.push({ arm, question_id: q.question_id, hypothesis: await o.answer(arm, c.text, q) });
    }
    return { rows, context, hypotheses };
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

/** Averages the context rows per arm, overall and per question type. */
export function summarizeContext(rows: ContextRow[]) {
  return Object.fromEntries(CONTEXT_ARMS.map((arm) => {
    const ofArm = rows.filter((r) => r.arm === arm);
    const avg = (rs: ContextRow[]) => ({
      evidence_any: round(mean(rs.map((r) => r.evidence_any))), evidence_all: round(mean(rs.map((r) => r.evidence_all))),
      tokens: round(mean(rs.map((r) => r.tokens))), cut: round(mean(rs.map((r) => (r.cut ? 1 : 0)))),
    });
    const types = [...new Set(ofArm.map((r) => r.question_type))].sort();
    return [arm, { ...avg(ofArm), by_type: Object.fromEntries(types.map((t) => [t, avg(ofArm.filter((r) => r.question_type === t))])) }];
  }));
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Abstention questions have no answer session, so retrieval can't be scored on them. */
export const scorable = (q: Question) => !q.question_id.endsWith("_abs") && q.answer_session_ids.length > 0;

/** An even spread across the file, so a short run still covers every question type. */
export function sample<T>(xs: T[], n: number): T[] {
  if (n >= xs.length) return xs;
  return Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!);
}
