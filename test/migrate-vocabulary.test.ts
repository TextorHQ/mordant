import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { appendEvent, verifyLedger, type LedgerOp } from "../src/services/ledger.js";

const migrations = join(process.cwd(), "src/db/migrations");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A database as it stood at migration 0024: one memory in each old status, a pin, a share, and a ledger of old ops. */
async function at0024() {
  const dataDir = mkdtempSync(join(tmpdir(), "mordant-vocab-"));
  dirs.push(dataDir);
  const lite = await PGlite.create(join(dataDir, "pg"));
  await lite.exec("create table schema_migration (name text primary key, applied_at timestamptz not null default now())");
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    if (file >= "0025") break;
    await lite.exec(`begin;\n${readFileSync(join(migrations, file), "utf8")}\ninsert into schema_migration (name) values ('${file}');\ncommit;`);
  }
  const q = { query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows };
  const one = async (sql: string, params: unknown[]) => (await q.query<{ id: string }>(sql, params))[0]!.id;
  const tenant = await one("insert into tenant (name) values ('t') returning id", []);
  const principal = (kind: string, name: string) =>
    one("insert into principal (tenant_id, kind, display_name) values ($1, $2, $3) returning id", [tenant, kind, name]);
  const person = await principal("person", "Olivia");
  const agent = await principal("agent", "Helper");
  const audience = await one("insert into audience (tenant_id, kind, member_hash) values ($1, 'owner_only', 'h') returning id", [tenant]);
  const memory = (status: string, kind = "fact", skillName: string | null = null, pinned = false) =>
    one(
      `insert into memory_record (tenant_id, owner_id, writer_id, kind, status, content_text, source_type, source_trust, audience_id, skill_name, kept_in_mind_at)
       values ($1, $2, $2, $3, $4, $5, 'user_stated', 't1_verified_user', $6, $7, ${pinned ? "now()" : "null"}) returning id`,
      [tenant, person, kind, status, `a ${status} memory`, audience, skillName],
    );
  const ids = {
    candidate: await memory("candidate"),
    active: await memory("active", "fact", null, true),
    archived: await memory("archived"),
    tombstoned: await memory("tombstoned", "skill"),
  };
  await q.query("insert into mind_share (tenant_id, memory_id, agent_id, shared_by) values ($1, $2, $3, $4)", [tenant, ids.active, agent, person]);

  // Events written before the rename, hashed with the op names of the day.
  for (const op of ["remember", "promote", "keep_in_mind", "mind_share", "release_from_mind", "mind_unshare", "supersede", "forget"]) {
    await appendEvent(q, { tenantId: tenant, actorId: person, op: op as LedgerOp, recordId: ids.active, detail: { n: op.length } });
  }
  expect(await verifyLedger(q, tenant)).toBeNull();
  const ledger = await q.query("select seq, op, detail, prev_hash, hash from event_log where tenant_id = $1 order by seq", [tenant]);
  await lite.close();
  return { dataDir, tenant, ids, agent, ledger };
}

it("renames the stored words on an existing database and leaves its hash chain intact", async () => {
  const { dataDir, tenant, ids, agent, ledger } = await at0024();
  const ctx = await createContext({ config: loadConfig({ DATA_DIR: dataDir }) });
  try {
    const status = async (id: string) => (await ctx.db.query<{ status: string }>("select status from memory_record where id = $1", [id]))[0]!.status;
    expect(await status(ids.candidate)).toBe("proposed");
    expect(await status(ids.active)).toBe("active");
    expect(await status(ids.archived)).toBe("superseded");
    expect(await status(ids.tombstoned)).toBe("erased");

    const [pin] = await ctx.db.query<{ pinned_at: string | null }>("select pinned_at from memory_record where id = $1", [ids.active]);
    expect(pin!.pinned_at).not.toBeNull();
    const shares = await ctx.db.query<{ agent_id: string }>("select agent_id from memory_share where memory_id = $1", [ids.active]);
    expect(shares).toEqual([{ agent_id: agent }]);
    expect(await ctx.db.query("select to_regclass('mind_share') as t")).toEqual([{ t: null }]);

    // The new checks hold: an old status is refused, and a skill must be named unless it is erased.
    await expect(ctx.db.query("update memory_record set status = 'candidate' where id = $1", [ids.active])).rejects.toThrow();
    await expect(ctx.db.query("update memory_record set kind = 'skill' where id = $1", [ids.active])).rejects.toThrow();

    // No ledger row changed, and the chain verifies with the old op names in it.
    const after = await ctx.db.query("select seq, op, detail, prev_hash, hash from event_log where tenant_id = $1 order by seq", [tenant]);
    expect(after).toEqual(ledger);
    expect(after.map((e) => (e as { op: string }).op)).toContain("mind_share");
    expect(await verifyLedger(ctx.db, tenant)).toBeNull();

    // A new event with a new op name extends the same chain.
    await appendEvent(ctx.db, { tenantId: tenant, actorId: null, op: "share", recordId: ids.active });
    expect(await verifyLedger(ctx.db, tenant)).toBeNull();
  } finally {
    await ctx.db.close();
  }
});
