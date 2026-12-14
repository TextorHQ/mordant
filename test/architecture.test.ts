import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/**
 * The recall policy is the SQL in `admitted()` (src/access/admitted.ts). Any mention of memory_record anywhere else is a second policy.
 * A file belongs here only if it reads memory_record for a reason that is not "which memories may this reader see".
 * The check is the bare token, so a comma join, a schema prefix and a quoted name are all caught.
 */
const MAY_SELECT_MEMORY_RECORD = new Set([
  "src/access/admitted.ts",
  // The write path. It does not decide what a reader may see.
  "src/encode/remember.ts",
  // The expand readers (authors, skills) join memory_record for ids admitted() minted, for an agent and for the person's own view alike.
  "src/recall/expand.ts",
  // Joins memory_record to find a file's owner and state. It never returns a memory's content.
  "src/store/fade.ts",
  "src/review/pin.ts",
  // Reads each memory's words to embed them, for the server and for no reader. What recall returns still comes from admitted().
  "src/encode/embedding.ts",
  // Marks the episodes an agent replayed. What it hands over comes from admitted().
  "src/consolidate/cursor.ts",
  // The writes that change a memory after it was made: forget, supersede, approve. Each follows an id the caller was shown, and appends its ledger event in the same transaction.
  "src/revise/forget.ts",
  "src/revise/supersede.ts",
  "src/revise/approve.ts",
  // The person's own view: rows of the memories admitted() named, and the owner's changes to them.
  "src/review/browse.ts",
  "src/review/share.ts",
  "src/review/audit.ts",
  // Reads the rows of the memories admitted() named in a project mind, and writes a repository's files into it.
  "src/minds/publish.ts",
]);

const MENTIONS_MEMORY_RECORD = /\bmemory_record\b/i;

// A view or function body that reads memory_record is a recall path the source scan cannot see.
const DEFINES_VIEW_OR_FUNCTION =
  /\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|recursive|materialized)\s+)*(?:view|function)\b/gi;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory()
      ? sourceFiles(path)
      : e.name.endsWith(".ts")
        ? [path]
        : [];
  });
}

/** Returns the files that mention memory_record and are not allowed to. */
function offenders(root: string, allowed: ReadonlySet<string>): string[] {
  return sourceFiles(join(root, "src"))
    .map((f) => relative(root, f))
    .filter(
      (f) =>
        !allowed.has(f) &&
        MENTIONS_MEMORY_RECORD.test(readFileSync(join(root, f), "utf8")),
    );
}

it("mentions memory_record only in the files that own the recall policy", () => {
  const bad = offenders(process.cwd(), MAY_SELECT_MEMORY_RECORD);
  expect(
    bad,
    `${bad.join(", ")} mentions memory_record. Read memories through admitted() in src/access/admitted.ts, or add the file to MAY_SELECT_MEMORY_RECORD with the reason it never decides what a reader may see.`,
  ).toEqual([]);
});

it("keeps every allowlisted file real, so the list cannot drift", () => {
  const stale = [...MAY_SELECT_MEMORY_RECORD].filter(
    (f) => !MENTIONS_MEMORY_RECORD.test(readFileSync(f, "utf8")),
  );
  expect(stale).toEqual([]);
});

/** Returns the view and function definitions in `sql` that mention memory_record. */
function viewsAndFunctionsReadingMemoryRecord(sql: string): string[] {
  const starts = [...sql.matchAll(DEFINES_VIEW_OR_FUNCTION)].map(
    (m) => m.index,
  );
  return starts
    .map((start) => {
      const rest = sql.slice(start + 1);
      const next = rest.search(/^\s*(?:create|alter|drop)\b/im);
      return sql.slice(start, next === -1 ? undefined : start + 1 + next);
    })
    .filter((definition) => MENTIONS_MEMORY_RECORD.test(definition));
}

it("never creates a view or function that reads memory_record", () => {
  const dir = join(process.cwd(), "src/db/migrations");
  const bad = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .filter(
      (f) =>
        viewsAndFunctionsReadingMemoryRecord(readFileSync(join(dir, f), "utf8"))
          .length > 0,
    );
  expect(
    bad,
    `${bad.join(", ")} defines a view or function that reads memory_record. That is a recall policy outside admitted() in src/access/admitted.ts.`,
  ).toEqual([]);
});

it("catches each way of writing memory_record that a from/join pattern missed", () => {
  for (const text of [
    "from memory_fact f, memory_record m",
    "from public.memory_record",
    'from "memory_record"',
  ]) {
    expect(MENTIONS_MEMORY_RECORD.test(text), text).toBe(true);
  }
  expect(
    viewsAndFunctionsReadingMemoryRecord(
      "create view v as select * from memory_record;\ncreate table t (a int);",
    ),
  ).toHaveLength(1);
  expect(
    viewsAndFunctionsReadingMemoryRecord(
      "create function f() returns int as $$ select count(*) from public.memory_record $$ language sql;",
    ),
  ).toHaveLength(1);
  expect(
    viewsAndFunctionsReadingMemoryRecord(
      "create view v as select 1;\ncreate table t as select * from memory_record;",
    ),
  ).toEqual([]);
});

const ADMITTED_FILE = "src/access/admitted.ts";

/**
 * Casting to AdmittedId or Admitted, or typing a query's rows as one, makes an id that admitted() never saw look as if it had.
 * Only src/access/admitted.ts may do that.
 */
const MINTS_ADMITTED = /\bas\s+(?:readonly\s+)?Admitted(?:Id)?\b|\bquery\s*<[^()]*\bAdmitted(?:Id)?\b/;

it("mints AdmittedId only in src/access/admitted.ts", () => {
  const root = process.cwd();
  const bad = sourceFiles(join(root, "src"))
    .map((f) => relative(root, f))
    .filter((f) => f !== ADMITTED_FILE && MINTS_ADMITTED.test(readFileSync(join(root, f), "utf8")));
  expect(
    bad,
    `${bad.join(", ")} casts to AdmittedId or Admitted. Only ${ADMITTED_FILE} mints one. Get the id from admitted(), then pass it on.`,
  ).toEqual([]);
});

it("catches each way of minting an AdmittedId and lets annotations through", () => {
  for (const text of [
    "const ids = rows as AdmittedId[];",
    "return rows as unknown as Admitted[];",
    "q.query<{ id: AdmittedId }>(sql)",
    "q.query<Admitted>(sql)",
  ]) {
    expect(MINTS_ADMITTED.test(text), text).toBe(true);
  }
  for (const text of [
    "async function f(ids: readonly AdmittedId[]) {}",
    "const end = new Map<AdmittedId, string>();",
    "q.query<{ id: string }>(sql, [ids as string[]])",
  ]) {
    expect(MINTS_ADMITTED.test(text), text).toBe(false);
  }
});
