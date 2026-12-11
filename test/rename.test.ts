import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apply, plan } from "../scripts/rename.js";

let dir: string;
const read = (f: string) => readFileSync(join(dir, f), "utf8");

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "rename-"));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", strict: true }, include: ["*.ts"] }));
  writeFileSync(
    join(dir, "svc.ts"),
    `export class Svc {
  recall(who: string, n: number) { return who.repeat(n); }
  other() { return "recall"; } // recall
}
export function recall() { return 1; }
`,
  );
  writeFileSync(
    join(dir, "use.ts"),
    `import { Svc, recall } from "./svc.js";
const ctx = { svc: new Svc() };
export const a = ctx.svc.recall("a", 2);
export const b = recall();
const recallLabel = "recall";
export const c = { recall };
`,
  );
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("renames a method by symbol, and leaves strings, comments and a same-named function alone", () => {
  apply(plan(dir, "rename", "svc.ts", "Svc.recall", { to: "remind" }));
  expect(read("svc.ts")).toContain("remind(who: string");
  expect(read("svc.ts")).toContain('return "recall"; } // recall');
  expect(read("svc.ts")).toContain("export function recall()");
  expect(read("use.ts")).toContain('ctx.svc.remind("a", 2)');
  expect(read("use.ts")).toContain("recall()");
});

it("keeps the property name when it renames a variable that a shorthand property uses", () => {
  apply(plan(dir, "rename", "svc.ts", "recall", { to: "again" }));
  expect(read("use.ts")).toContain("{ recall: again }");
  expect(read("use.ts")).toContain("const b = again()");
});

it("turns a method call into a function call, stripping a suffix from the receiver", () => {
  apply(plan(dir, "to-function", "svc.ts", "Svc.remind", { strip: ".svc" }));
  expect(read("use.ts")).toContain('remind(ctx, "a", 2)');
});
