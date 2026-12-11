import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { CHANNEL_KINDS, CLASSIFICATIONS, MEMORY_KINDS, SOURCE_TYPES } from "../src/domain.js";
import { testContext } from "./helpers.js";

let ctx: Ctx;
beforeAll(async () => {
  ctx = await testContext();
});
afterAll(() => ctx.db.close());

/** Every value TypeScript accepts must also pass the database's check constraint, and nothing else. */
it.each([
  ["memory_record", "kind", MEMORY_KINDS],
  ["memory_record", "source_type", SOURCE_TYPES],
  ["channel", "kind", CHANNEL_KINDS],
] as const)("%s.%s matches its TypeScript enum", async (table, column, values) => {
  const [row] = await ctx.db.query<{ def: string }>(
    `select string_agg(pg_get_constraintdef(c.oid), ' ') as def
     from pg_constraint c join pg_class t on t.oid = c.conrelid
     where t.relname = $1 and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%(' || $2 || ' = ANY%'`,
    [table, column],
  );
  const inDb = [...row!.def.matchAll(/'([a-z_0-9]+)'::text/g)].map((m) => m[1]).sort();
  expect(inDb).toEqual([...values].sort());
});

it("ranks classifications in the same order as TypeScript", async () => {
  for (const [i, c] of CLASSIFICATIONS.entries()) {
    const [r] = await ctx.db.query<{ n: number }>("select classification_rank($1) as n", [c]);
    expect(r!.n).toBe(i);
  }
});

it("gathers the planner's statistics on an embedded database as a table grows, since PGlite has no autovacuum", async () => {
  await ctx.db.exec("create table grows (id int, word text)");
  const analyzed = async () =>
    (await ctx.db.query<{ n: number }>("select count(*)::int as n from pg_stats where tablename = 'grows'"))[0]!.n;
  expect(await analyzed()).toBe(0);
  for (let i = 0; i < 200; i++) await ctx.db.query("insert into grows select g, md5(g::text) from generate_series(1, 50) g");
  expect(await analyzed()).toBeGreaterThan(0);
});

it("holds nothing of the hosted server, which is gone", async () => {
  const tables = await ctx.db.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'public' and table_name ~ '^(oauth|scim|oidc)_'",
  );
  expect(tables).toEqual([]);
  const columns = await ctx.db.query<{ c: string }>(
    `select table_name || '.' || column_name as c from information_schema.columns
     where table_schema = 'public' and column_name in ('client_id', 'client_name', 'refresh_hash', 'token_expires_at', 'plan', 'issuer', 'external_sub')
        or table_schema = 'public' and column_name ~ '^(stripe|oidc)_'`,
  );
  expect(columns).toEqual([]);
});

it("holds no column that nothing reads, and no status that nothing sets", async () => {
  const columns = await ctx.db.query<{ c: string }>(
    `select column_name as c from information_schema.columns
     where table_name = 'memory_record' and column_name in ('label', 'content_hash', 'consent_ref', 'sensitive_tags')`,
  );
  expect(columns).toEqual([]);
  const [status] = await ctx.db.query<{ def: string }>(
    "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'memory_record_status_check'",
  );
  expect([...status!.def.matchAll(/'([a-z]+)'::text/g)].map((m) => m[1]).sort()).toEqual(["active", "archived", "candidate", "tombstoned"]);
});
