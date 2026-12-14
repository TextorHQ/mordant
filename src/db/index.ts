import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite, parse, protocol } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

/** The few database operations the app needs. Embedded PGlite implements them. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction. Rolls back if fn throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Runs a script with many statements and no parameters. */
  exec(sql: string): Promise<void>;
  /**
   * Lets work that follows writes run without polling. `committed` is called after each transaction commits, and
   * `wroteMemory` says whether it inserted a memory or a cue, so a read-only transaction can be told apart.
   * `closing` is awaited when the database closes, before it does, so that work can stop cleanly.
   */
  watch(w: { committed(wroteMemory: boolean): void; closing(): Promise<void> }): void;
  close(): Promise<void>;
}

/** Enough for every query the app writes; dynamic SQL past this evicts the least recently used. */
const MAX_STATEMENTS = 256;

class EmbeddedDb implements Db {
  /** PGlite runs one query at a time; a queue keeps transactions from interleaving. */
  private chain: Promise<unknown> = Promise.resolve();
  private sinceCheck = 0;
  constructor(private lite: PGlite) {}
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    if (++this.sinceCheck === 100) {
      this.sinceCheck = 0;
      this.chain = this.chain.then(() => this.analyzeGrown()).catch(() => undefined);
    }
    return next;
  }
  /**
   * PGlite has no autovacuum, so nothing else gathers the planner's statistics, and without them it plans every
   * table as if it were small. This analyzes each table that has grown by a tenth since it was last analyzed.
   */
  private async analyzeGrown() {
    const { rows } = await this.lite.query<{ name: string }>(
      `select oid::regclass::text as name from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r'
         and pg_relation_size(oid) / current_setting('block_size')::int > relpages * 1.1 + 8`);
    for (const r of rows) await this.lite.exec(`analyze ${r.name}`);
  }
  /**
   * Named prepared statements by SQL text, least recently used first. PGlite's own query() parses, analyzes and
   * describes every call from scratch; a named statement does that once, and only the plan is made per call.
   */
  private statements = new Map<string, { name: string; types: number[] }>();
  private named = 0;
  /**
   * Runs a query with parameters through a named statement. Postgres re-analyzes it itself when a table it reads
   * changes; when a change alters what the statement returns, Postgres refuses it (0A000), so it is dropped and,
   * outside a transaction that the refusal has aborted, prepared again once.
   */
  private async prepared<T>(sql: string, params: unknown[], inTx: boolean): Promise<T[]> {
    try {
      return await this.preparedOnce<T>(sql, params, inTx);
    } catch (e) {
      if ((e as { code?: string }).code !== "0A000" || !this.statements.has(sql)) throw e;
      await this.forget(sql);
      if (inTx) throw e;
      return this.preparedOnce<T>(sql, params, inTx);
    }
  }
  private async forget(sql: string) {
    const s = this.statements.get(sql);
    if (!s) return;
    this.statements.delete(sql);
    const { serialize } = protocol;
    await this.lite.runExclusive(async () => {
      await this.lite.execProtocolStream(serialize.close({ type: "S", name: s.name }), { syncToFs: false });
      await this.lite.execProtocolStream(serialize.sync(), { syncToFs: false });
    });
  }
  private async preparedOnce<T>(sql: string, params: unknown[], inTx: boolean): Promise<T[]> {
    if (this.lite.closed) throw new Error("PGlite is closed");
    const { serialize } = protocol;
    const send = (m: Uint8Array) => this.lite.execProtocolStream(m, { syncToFs: false });
    const out = await this.lite.runExclusive(async () => {
      const out = [];
      try {
        let s = this.statements.get(sql);
        if (s) this.statements.delete(sql);
        else {
          const name = `s${++this.named}`;
          await send(serialize.parse({ name, text: sql }));
          const described = await send(serialize.describe({ type: "S", name }));
          s = { name, types: parse.parseDescribeStatementResults(described) };
          if (this.statements.size >= MAX_STATEMENTS) {
            const [oldest, { name: gone }] = this.statements.entries().next().value!;
            this.statements.delete(oldest);
            await send(serialize.close({ type: "S", name: gone }));
          }
        }
        this.statements.set(sql, s);
        const values = params.map((v, i) => (v == null ? null : (this.lite.serializers[s.types[i]!] ?? String)(v)));
        out.push(...(await send(serialize.bind({ statement: s.name, values }))));
        out.push(...(await send(serialize.describe({ type: "P" }))));
        out.push(...(await send(serialize.execute({}))));
      } finally {
        out.push(...(await send(serialize.sync())));
      }
      return out;
    });
    if (!inTx) await this.lite.syncToFs();
    return parse.parseResults(out, this.lite.parsers)[0]!.rows as T[];
  }
  query<T>(sql: string, params: unknown[] = []) {
    return this.serial(async () =>
      params.length ? this.prepared<T>(sql, params, false) : (await this.lite.query<T>(sql)).rows,
    );
  }
  /** A script may change the schema, so the statements prepared before it are dropped rather than trusted after it. */
  exec(sql: string) {
    return this.serial(async () => {
      await this.lite.exec(sql);
      if (this.statements.size) {
        this.statements.clear();
        await this.lite.exec("deallocate all");
      }
    });
  }
  private watchers: { committed(wroteMemory: boolean): void; closing(): Promise<void> }[] = [];
  watch(w: { committed(wroteMemory: boolean): void; closing(): Promise<void> }) {
    this.watchers.push(w);
  }
  async tx<T>(fn: (q: Queryable) => Promise<T>) {
    let wroteMemory = false;
    const result = await this.serial(() =>
      this.lite.transaction(async (t) =>
        fn({
          query: async <R>(sql: string, params: unknown[] = []) => {
            wroteMemory ||= WRITES_MEMORY.test(sql);
            return params.length ? this.prepared<R>(sql, params, true) : (await t.query<R>(sql)).rows;
          },
        }),
      ),
    );
    for (const w of this.watchers) w.committed(wroteMemory);
    return result;
  }
  async close() {
    await Promise.all(this.watchers.map((w) => w.closing()));
    return this.lite.close();
  }
}

/** A statement that adds a memory or a cue: the only writes that give the embedder something to do. */
const WRITES_MEMORY = /\binsert\s+into\s+memory_(?:record|cue)\b/i;

export async function openDb(opts: { dataDir?: string; inMemory?: boolean }): Promise<Db> {
  let db: Db;
  if (opts.inMemory) {
    db = new EmbeddedDb(await PGlite.create({ extensions: { vector } }));
  } else {
    const dir = join(opts.dataDir ?? "./data", "pg");
    mkdirSync(dir, { recursive: true });
    db = new EmbeddedDb(await PGlite.create(dir, { extensions: { vector } }));
  }
  // A generic plan cannot fold away the "$n is null or ..." filters admitted() is built from, and ran its calls about
  // 15 times slower. So every statement keeps a custom plan, and the cache saves only parsing and analysis.
  await db.exec("set plan_cache_mode = force_custom_plan");
  await migrate(db);
  return db;
}

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "migrations");

export async function migrate(db: Db) {
  await db.exec(
    "create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await db.query<{ name: string }>("select name from schema_migration")).map((r) => r.name));
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    await db.exec(`begin;\n${sql}\ninsert into schema_migration (name) values ('${file}');\ncommit;`);
  }
}
