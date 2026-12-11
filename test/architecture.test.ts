import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/**
 * The recall policy is the SQL in `admitted()`. A select on memory_record anywhere else is a second policy.
 * A file belongs here only if it reads memory_record for a reason that is not "which memories may this reader see".
 */
const MAY_SELECT_MEMORY_RECORD = new Set([
  "src/services/memory.ts",
  // Joins memory_record to find a file's owner and state. It never returns a memory's content.
  "src/services/dreaming.ts",
]);

const SELECTS_MEMORY_RECORD = /\b(from|join)\s+memory_record\b/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? sourceFiles(path) : e.name.endsWith(".ts") ? [path] : [];
  });
}

/** Returns the files that select from memory_record and are not allowed to. */
function offenders(root: string, allowed: ReadonlySet<string>): string[] {
  return sourceFiles(join(root, "src"))
    .map((f) => relative(root, f))
    .filter((f) => !allowed.has(f) && SELECTS_MEMORY_RECORD.test(readFileSync(join(root, f), "utf8")));
}

it("selects from memory_record only in the files that own the recall policy", () => {
  const bad = offenders(process.cwd(), MAY_SELECT_MEMORY_RECORD);
  expect(
    bad,
    `${bad.join(", ")} selects from memory_record. Read memories through Memories.admitted() in src/services/memory.ts, or add the file to MAY_SELECT_MEMORY_RECORD with the reason it never decides what a reader may see.`,
  ).toEqual([]);
});

it("keeps every allowlisted file real, so the list cannot drift", () => {
  const stale = [...MAY_SELECT_MEMORY_RECORD].filter((f) => !SELECTS_MEMORY_RECORD.test(readFileSync(f, "utf8")));
  expect(stale).toEqual([]);
});
