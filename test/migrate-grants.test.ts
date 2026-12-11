import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { sha256 } from "../src/services/crypto.js";
import { verifyLedger } from "../src/services/ledger.js";

const migrations = join(process.cwd(), "src/db/migrations");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A database as it stood before migration 0023, holding three grants that name belief or schema. */
async function before0023() {
  const dataDir = mkdtempSync(join(tmpdir(), "mordant-grants-"));
  dirs.push(dataDir);
  const lite = await PGlite.create(join(dataDir, "pg"));
  await lite.exec("create table schema_migration (name text primary key, applied_at timestamptz not null default now())");
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    if (file >= "0023") break;
    await lite.exec(`begin;\n${readFileSync(join(migrations, file), "utf8")}\ninsert into schema_migration (name) values ('${file}');\ncommit;`);
  }
  const { rows: [t] } = await lite.query<{ id: string }>("insert into tenant (name) values ('t') returning id");
  const tenant = t!.id;
  const principal = async (kind: string, name: string) =>
    (await lite.query<{ id: string }>("insert into principal (tenant_id, kind, display_name) values ($1, $2, $3) returning id", [tenant, kind, name])).rows[0]!.id;
  const person = await principal("person", "Olivia");
  const agent = await principal("agent", "Helper");
  const grant = async (token: string, kinds: string[]) => {
    await lite.query(
      "insert into agent_grant (tenant_id, person_id, agent_id, details, token_hash, token_prefix) values ($1, $2, $3, $4, $5, $6)",
      [tenant, person, agent, JSON.stringify({ type: "mordant/memory", kinds }), sha256(token), token.slice(0, 6)],
    );
  };
  await grant("mixed-token", ["episode", "belief", "fact", "schema"]);
  await grant("retired-only-token", ["belief", "schema"]);
  await grant("clean-token", ["episode"]);
  await lite.close();
  return { dataDir, tenant };
}

it("keeps a grant that named belief or schema working, and revokes one left with no kind", async () => {
  const { dataDir, tenant } = await before0023();
  const ctx = await createContext({ config: loadConfig({ DATA_DIR: dataDir }) });
  try {
    expect((await ctx.accounts.callerForAgentToken("mixed-token"))?.details.kinds).toEqual(["episode", "fact"]);
    expect((await ctx.accounts.callerForAgentToken("clean-token"))?.details.kinds).toEqual(["episode"]);
    expect(await ctx.accounts.callerForAgentToken("retired-only-token")).toBeNull();

    const revoked = await ctx.db.query<{ op: string }>("select op from event_log where tenant_id = $1 and op = 'grant_revoked'", [tenant]);
    expect(revoked).toHaveLength(1);
    expect(await verifyLedger(ctx.db, tenant)).toBeNull();
  } finally {
    await ctx.db.close();
  }
});
