/**
 * Codemod on the TypeScript language service (the native one in typescript 7, `typescript/unstable/sync`).
 * It finds references by symbol, not by text, so a rename never touches a string, a comment or an unrelated name.
 *
 *   tsx scripts/rename.ts rename <file> <name> <newName> [--write]
 *   tsx scripts/rename.ts to-function <file> <Class.method> [--strip <suffix>] [--write]
 *
 * <name> is `Class.member` or a top-level name in <file>. It prints one line per edit and changes nothing without --write.
 *
 * rename       Renames the declaration and every reference to it, in every file of tsconfig.json (src, test, evals).
 * to-function  Rewrites each call `recv.method(a, b)` into `method(recv, a, b)`. `--strip .memories` drops that suffix from
 *              the receiver, so `ctx.memories.recall(c, i)` becomes `recall(ctx, c, i)`. It does not write the function.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isCallExpression, isIdentifier, isPropertyAccessExpression, isShorthandPropertyAssignment, type Node } from "typescript/unstable/ast";
import { API, type Project } from "typescript/unstable/sync";

export type Edit = { file: string; start: number; end: number; text: string };

/** Finds the identifier that names `Class.member` or a top-level `name` in the file. */
function declaration(project: Project, file: string, dotted: string) {
  const sf = project.program.getSourceFile(file);
  if (!sf) throw new Error(`${file} is not in the project`);
  const [outer, inner] = dotted.includes(".") ? (dotted.split(".") as [string, string]) : [undefined, dotted];
  const named = (n: Node, name: string): Node | undefined => {
    const id = (n as { name?: Node }).name;
    return id && isIdentifier(id) && id.text === name ? id : undefined;
  };
  const found: Node[] = [];
  const walk = (n: Node, inOuter: boolean): void => {
    const hit = named(n, inner);
    if (hit && (outer === undefined ? n.parent === sf || n.parent.parent === sf : inOuter)) found.push(hit);
    const enters = outer !== undefined && !!named(n, outer);
    n.forEachChild((c) => void walk(c, inOuter || enters));
  };
  sf.forEachChild((c) => void walk(c, false));
  if (found.length !== 1) throw new Error(`${dotted} matches ${found.length} declarations in ${file}; expected 1`);
  return found[0]!;
}

function references(project: Project, id: Node): Node[] {
  const seen = new Map<string, Node>();
  for (const entry of project.checker.getReferencedSymbolsForNode(id, id.getStart())) {
    for (const h of entry.references) {
      const n = h.resolve(project);
      if (n) seen.set(`${n.getSourceFile().fileName}:${n.getStart()}`, n);
    }
  }
  // The definition handle resolves to the whole declaration, so the name node comes in on its own.
  seen.set(`${id.getSourceFile().fileName}:${id.getStart()}`, id);
  return [...seen.values()];
}

export function planRename(project: Project, file: string, name: string, to: string): Edit[] {
  const id = declaration(project, file, name) as Node & { text: string };
  return references(project, id).map((n) => {
    const text = (n as Node & { text: string }).text;
    if (text !== id.text) throw new Error(`${n.getSourceFile().fileName}:${n.getStart()} is ${text}, not ${id.text}`);
    // `{ name }` keeps the property called `name` while the variable gets the new name.
    const replacement = isShorthandPropertyAssignment(n.parent) ? `${id.text}: ${to}` : to;
    return { file: n.getSourceFile().fileName, start: n.getStart(), end: n.getEnd(), text: replacement };
  });
}

export function planToFunction(project: Project, file: string, name: string, strip: string): Edit[] {
  const id = declaration(project, file, name) as Node & { text: string };
  const edits: Edit[] = [];
  for (const n of references(project, id)) {
    const access = n.parent;
    if (n === id || !isPropertyAccessExpression(access) || access.name !== n) continue;
    const call = access.parent;
    if (!isCallExpression(call) || call.expression !== access) throw new Error(`${n.getSourceFile().fileName}:${n.getStart()} uses ${id.text} without calling it`);
    const source = readFileSync(n.getSourceFile().fileName, "utf8");
    const receiver = source.slice(access.expression.getStart(), access.expression.getEnd());
    const arg = strip && receiver.endsWith(strip) ? receiver.slice(0, -strip.length) : receiver;
    const open = source.indexOf("(", n.getEnd());
    const empty = call.arguments.length === 0;
    edits.push({ file: n.getSourceFile().fileName, start: access.expression.getStart(), end: open + 1, text: `${id.text}(${arg}${empty ? "" : ", "}` });
  }
  return edits;
}

export function apply(edits: readonly Edit[]): void {
  const byFile = new Map<string, Edit[]>();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const [file, list] of byFile) {
    let text = readFileSync(file, "utf8");
    for (const e of [...list].sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
    writeFileSync(file, text);
  }
}

/** Plans a command for the project at `cwd/tsconfig.json`. Applies nothing. */
export function plan(cwd: string, command: string, file: string, name: string, extra: { to?: string; strip?: string } = {}): Edit[] {
  const api = new API({ cwd });
  try {
    const project = api.updateSnapshot({ openProject: resolve(cwd, "tsconfig.json") }).getProjects()[0]!;
    const path = resolve(cwd, file);
    if (command === "rename" && extra.to) return planRename(project, path, name, extra.to);
    if (command === "to-function") return planToFunction(project, path, name, extra.strip ?? "");
    throw new Error("usage: see the header of scripts/rename.ts");
  } finally {
    api.close();
  }
}

function main(argv: string[]): void {
  const write = argv.includes("--write");
  const stripAt = argv.indexOf("--strip");
  const strip = stripAt >= 0 ? (argv[stripAt + 1] ?? "") : "";
  const [command, file, name, to] = argv.filter((a, i) => !a.startsWith("--") && (stripAt < 0 || i !== stripAt + 1));
  if (!command || !file || !name) throw new Error("usage: see the header of scripts/rename.ts");
  const edits = plan(process.cwd(), command, file, name, { to, strip });
  for (const e of edits) console.log(`${e.file}:${e.start} -> ${e.text}`);
  console.log(`${edits.length} edits in ${new Set(edits.map((e) => e.file)).size} files${write ? "" : " (dry run, pass --write)"}`);
  if (write) apply(edits);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main(process.argv.slice(2));
