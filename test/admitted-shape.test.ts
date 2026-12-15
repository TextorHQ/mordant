import { describe, expect, it } from "vitest";
import { admitted, anyWord, type Select } from "../src/access/admitted.js";
import { channelFor } from "../src/access/channel.js";
import type { Db, Queryable } from "../src/db/index.js";
import { NotFound, Scope, SELF_KINDS, WORLD_KINDS, type Caller } from "../src/domain.js";
import { audienceCovers } from "../src/services/roles.js";
import { score } from "../evals/leak/bench.js";
import { generate } from "../evals/leak/generate.js";
import { MordantSystem } from "../evals/leak/mordant.js";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { DIMS, fakeEmbedder, type ModelId } from "../src/encode/embedder.js";
import { Embedding } from "../src/encode/embedding.js";

/**
 * The channel query as it was before it read in three steps (visible, found, ranked), kept to prove the steps changed
 * nothing. Delete this test when the ranking changes on purpose.
 */
const before = (search: boolean) =>
  `with viewers as (select unnest($3::uuid[]) as pid),
        tsq as (${anyWord(4)})${search ? `,
        found as (
          select id, max(rank)::float8 as score from (
            select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
            union all
            select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
            union all
            select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
            union all
            select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
          ) r group by id)` : ""}
   select m.id, m.kind, m.content_text as content, m.classification, m.source_type, m.source_trust,
          case when m.writer_id <> m.owner_id then m.writer_id end as author_id,
          case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
               when m.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', m.agent_id)
               else '{"kind": "person"}'::jsonb end as mind,
          m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, ${search ? "found.score" : "0::float8 as score"}
   from ${search ? "found join memory_record m on m.id = found.id" : "memory_record m"}
   join audience a on a.id = m.audience_id
   left join shared_mind sm on sm.id = m.mind_id
   where m.tenant_id = $1
     and m.status = 'active'
     and m.kind = any($2::text[])
     and classification_rank(m.classification) <= $5
     and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
     and ($13::text is null or exists (
       select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
     and ($7::uuid[] is null or m.id = any($7::uuid[]))
     and ($9::uuid is null or m.agent_id = $9)
     and ($10::uuid is null or m.owner_id = $10)
     and (not $11 or m.consolidated_at is null)
     and ($12::uuid is null or m.audience_id = $12)
     and ($15::text is null or m.skill_name = $15)
     and (not $16 or (select q from tsq) is not null)
     and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
     and ($18::timestamptz is null or m.recorded_at > $18)
     and ($19::timestamptz is null or m.valid_to <= $19)
     and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))
     and ($21::jsonb is null
       or (m.mind_id is null and m.agent_id = $22::uuid)
       or exists (
         select 1 from jsonb_array_elements($21::jsonb) e
         where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
           and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
       or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
       or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
     and (
       a.kind = 'public'
       or (not $6 and not exists (
         select 1 from viewers v where not ${audienceCovers("m.audience_id", "v.pid")}))
     )
     and not exists (
       select 1 from jsonb_array_elements(m.source_refs) s
       where $6 or exists (
         select 1 from viewers v where not exists (
           select 1 from resource_access ra
           where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
             and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
   order by score desc, m.recorded_at desc, m.id
   limit $8`;

type Tally = { compared: number; rows: number; searched: number; differ: string[]; fused: number; fusedRows: number; foreign: string[]; displaced: string[] };

/** A database that runs the old query beside every channel admitted() query, in the same transaction, and tallies any difference. */
function comparing(db: Db, t: Tally): Db {
  const wrap = (q: Queryable): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const rows = await q.query<T>(sql, params);
      if (sql.includes("visible as not materialized") && params.length > 23) {
        // A search by meaning may only return what the same select returns with no query: the visible set, column for column but the score.
        const visible = await q.query(before(false), [...params.slice(0, 3), "", ...params.slice(4, 7), 100_000, ...params.slice(8, 15), false, ...params.slice(16, 23)]);
        const key = ({ score: _s, change: _c, ...r }: Record<string, unknown>) => JSON.stringify(r);
        const known = new Set((visible as Record<string, unknown>[]).map(key));
        t.fused++;
        t.fusedRows += rows.length;
        for (const r of rows as Record<string, unknown>[]) if (!known.has(key(r))) t.foreign.push(String(r.id));
      } else if (sql.includes("visible as not materialized")) {
        const search = params[3] !== "";
        const old = await q.query(before(search), params);
        t.compared++;
        t.rows += rows.length;
        if (search) t.searched++;
        // A priming's cued reads add each memory's change (M5). It is a column of its own, and every other must be the same.
        const same = (rows as Record<string, unknown>[]).map(({ change: _, ...r }) => r);
        if (JSON.stringify(old) !== JSON.stringify(same)) t.differ.push(JSON.stringify(params));
      }
      return rows;
    },
  });
  return { ...wrap(db), tx: (fn) => db.tx((q) => fn(wrap(q))), exec: (sql) => db.exec(sql), watch: (w) => db.watch(w), close: () => db.close() };
}

describe("admitted() in three steps", () => {
  it("returns the same rows in the same order as the query before it, for every reader and select", async () => {
    const ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: fakeEmbedder() });
    const t: Tally = { compared: 0, rows: 0, searched: 0, differ: [], fused: 0, fusedRows: 0, foreign: [], displaced: [] };
    // With embeddings off the query is main's, score included. The second pass below reads with meaning through the same database.
    const c = { ...ctx, db: comparing(ctx.db, t), embedding: new Embedding(ctx.db, null) };
    try {
      const systems: MordantSystem[] = [];
      // The leak scenarios read through recall, self, priming and the person's view, every one through the comparing database.
      await score([1, 2, 3, 4, 5, 6].map(generate), async (s) => {
        const sys = await MordantSystem.create(c, s.world, `shape-${s.seed}`);
        systems.push(sys);
        return sys;
      });

      // Then every select field, for every grant in every channel of each scenario's final state.
      const now = Date.now();
      for (const sys of systems) {
        const callers: Caller[] = sys["callers"];
        const channels: string[] = sys["channels"];
        const people: string[] = sys["people"];
        const memories: string[] = sys["memories"];
        const said: string[] = sys["said"];
        const tenant = callers[0]!.tenant;
        const [cue] = await ctx.db.query<{ dimension: string; value: string }>("select dimension, value from memory_cue where tenant_id = $1 limit 1", [tenant]);
        const audiences = await ctx.db.query<{ id: string }>("select distinct audience_id as id from memory_record where tenant_id = $1", [tenant]);
        const words = [...new Set(said.join(" ").toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 3))];
        const selects: Select[] = [
          { query: "", limit: 100 },
          { query: "", limit: 3 },
          { query: words.slice(0, 3).join(" "), limit: 100 },
          { query: words.slice(3, 12).join(" "), limit: 5 },
          { query: words.slice(0, 2).join(" "), matchOnly: true, limit: 30 },
          { query: "the of and", limit: 100 },
          { query: "the of and", matchOnly: true, limit: 100 },
          { query: "", matchOnly: true, limit: 100 },
          { query: "", kinds: ["fact"], pinned: true, limit: 100 },
          { query: "", kinds: ["intent"], dueBefore: new Date(now + 7 * 86_400_000), limit: 100 },
          { query: "", recordedAfter: new Date(now - 86_400_000), limit: 100 },
          { query: "", subjectIds: people.slice(0, 2), limit: 30 },
          { query: "", ids: memories.slice(0, 12), limit: 12 },
          { query: words[0] ?? "x", ids: memories, limit: 100 },
          { query: "", kinds: ["episode"], ownerId: people[0], unconsolidated: true, limit: 100 },
          ...audiences.map((a) => ({ query: "", audienceId: a.id, limit: 100 })),
          ...(cue ? [{ query: "", cue, limit: 100 }, { query: words[1] ?? "x", cue, limit: 100 }] : []),
          { query: "", kinds: ["skill"], skillName: "nothing-by-this-name", limit: 1 },
        ];
        let drained = false;
        for (const caller of callers) {
          selects.push({ query: "", agentId: caller.agent!, limit: 100 });
          for (const channelId of channels) {
            const channel = await channelFor(ctx.db, caller, channelId).catch((e) => {
              if (e instanceof NotFound) return null;
              throw e;
            });
            if (!channel) continue;
            await c.db.tx(async (q) => {
              for (const s of selects) await admitted(q, { via: "channel", caller, channel }, s);
            });
            if (!drained) await ctx.embedding.drain(), (drained = true);
            for (const s of selects.filter((s) => s.query.trim() !== "")) {
              const meaning = (await ctx.embedding.forQuery(s.query)) ?? undefined;
              const reader = { via: "channel" as const, caller, channel };
              const [words, both] = await c.db.tx(async (q) => [await admitted(q, reader, s), await admitted(q, reader, { ...s, meaning })]);
              // Words lead: every word hit keeps its place, and meaning only adds after them. A hit is a match the words ranked:
              // text with no words worth searching matches everything at 0, and those rows are no hits.
              const hits = words.filter((r) => r.score > 0);
              if (both.slice(0, hits.length).some((r, i) => r.id !== hits[i]!.id)) t.displaced.push(s.query);
            }
          }
        }
      }
    } finally {
      await ctx.db.close();
    }
    expect(t.differ).toEqual([]);
    expect(t.searched).toBeGreaterThan(100);
    expect(t.compared - t.searched).toBeGreaterThan(100);
    expect(t.rows).toBeGreaterThan(1000);
    expect(t.foreign).toEqual([]);
    expect(t.displaced).toEqual([]);
    expect(t.fused).toBeGreaterThan(100);
    expect(t.fusedRows).toBeGreaterThan(100);
  }, 600_000);
});

describe("admitted() with no vector", () => {
  /**
   * The SQL and parameters of a channel read with no vector, as text. The snapshot was written by main's admitted.ts, from before
   * recall by meaning, so with no vector the query is main's byte for byte. A meaning given with no search changes nothing either.
   */
  it("sends the database the same query as before recall by meaning", async () => {
    const seen: string[] = [];
    const q: Queryable = { query: async (sql: string, params: unknown[] = []) => (seen.push(`${sql}\n-- ${JSON.stringify(params)}`), []) } as Queryable;
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const caller = (minds: Scope["minds"]): Caller =>
      ({ tenant: id(1), person: id(2), agent: id(3), actor: id(3), grant: id(4), scope: Scope.parse({ minds }), defaultChannel: id(5) });
    const shared = { via: "channel" as const, caller: caller("all"), channel: { id: id(5), kind: "group" as const, subjectIds: [], viewerIds: [id(2), id(6)] } };
    const open = { via: "channel" as const, caller: caller([{ mind: "person" }, { mind: id(7), kinds: ["fact"] }]), channel: { id: id(8), kind: "public" as const, subjectIds: [], viewerIds: [] } };
    const meaning = { model: "stub@1" as ModelId, vector: new Float32Array(DIMS), floor: 0.5 };
    const selects: Select[] = [
      { query: "", kinds: SELF_KINDS, limit: 100, agentId: id(3) },
      { query: "Bob drives a vehicle", kinds: WORLD_KINDS, matchOnly: true, limit: 30, changes: true },
      { query: "", kinds: WORLD_KINDS, subjectIds: [id(9)], limit: 30, changes: true, meaning },
      { query: "the", cue: { dimension: "place", value: "Barn" }, limit: 10 },
      { query: "x", kinds: ["skill"], skillName: "n", ids: [id(10)], ownerId: id(2), unconsolidated: true, audienceId: id(11),
        recordedAfter: new Date("2026-01-01T00:00:00Z"), dueBefore: new Date("2026-02-01T00:00:00Z"), pinned: true, limit: 1 },
    ];
    for (const reader of [shared, open]) for (const s of selects) await admitted(q, reader, s);
    expect(seen).toHaveLength(10);
    await expect(seen.join("\n\n==========\n\n")).toMatchFileSnapshot("./__snapshots__/admitted-no-vector.sql");
  });
});
