/**
 * Moves one method out of a class into a free function in a stage module. Run it with tsx, once per method.
 *
 *   tsx scripts/split-memories.ts <file> <Class.method> <target> [--ctx db,media,config] [--as name]
 *                                 [--helpers a,b] [--fields x,y] [--export] [--write]
 *
 * <target> is appended to (or created). It writes no imports: the compiler names each one that is missing.
 * The method's doc comment travels with it. The body is rewritten:
 *   this.db  ->  ctx.db       this.store  ->  ctx.media       this.maxMediaBytes  ->  ctx.config.mediaMaxBytes
 *   this.name(  ->  name(     and  name(ctx,  for each name in --helpers, whose functions take the context
 * --ctx lists the keys the function reads from `Ctx`. With none, the function takes no context.
 * --fields names constructor fields read as this.x: they become ctx.x.
 * A `private` method stays unexported unless --export is given. Call sites move with `scripts/rename.ts to-function`.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};
const write = argv.includes("--write");
const [file, dotted, target] = argv.filter((a, i) => !a.startsWith("--") && !["--ctx", "--as", "--helpers", "--fields"].includes(argv[i - 1] ?? ""));
if (!file || !dotted || !target) throw new Error("usage: see the header of scripts/split-memories.ts");
const [cls, method] = dotted.split(".") as [string, string];
const keys = (flag("--ctx") ?? "").split(",").filter(Boolean);
const helpers = new Set((flag("--helpers") ?? "").split(",").filter(Boolean));
const fields = new Set((flag("--fields") ?? "").split(",").filter(Boolean));
const name = flag("--as") ?? method;

const lines = readFileSync(file, "utf8").split("\n");
const classAt = lines.findIndex((l) => l.startsWith(`export class ${cls} `) || l.startsWith(`class ${cls} `));
if (classAt < 0) throw new Error(`no class ${cls} in ${file}`);
const header = new RegExp(`^  (private )?(async )?(get )?${method}\\((.*)\\)(: .+)? \\{$`);
const at = lines.findIndex((l, i) => i > classAt && header.test(l));
if (at < 0) throw new Error(`no single-line method ${dotted} in ${file}`);
const end = lines.findIndex((l, i) => i > at && l === "  }");
let start = at;
if (lines[start - 1]?.trim() === "*/") {
  while (!lines[start - 1]!.trim().startsWith("/**")) start--;
  start--;
}
const [, priv, asyncKw, , params = "", ret = ""] = header.exec(lines[at]!)!;
const exported = !priv || argv.includes("--export");
const sig = `${exported ? "export " : ""}${asyncKw ?? ""}function ${name}(${[keys.length ? `ctx: Pick<Ctx, ${keys.map((k) => `"${k}"`).join(" | ")}>` : "", params].filter(Boolean).join(", ")})${ret} {`;

const doc = lines.slice(start, at).map((l) => l.slice(2));
const body = lines.slice(at + 1, end + 1).map((l) => l.slice(2));
const rewritten = body
  .join("\n")
  .replaceAll("this.db", "ctx.db")
  .replaceAll("this.store", "ctx.media")
  .replaceAll("this.maxMediaBytes", "ctx.config.mediaMaxBytes")
  .replace(/\(this, /g, "(ctx, ")
  .replace(/this\.(\w+)\b(?!\()/g, (all, f: string) => (fields.has(f) ? `ctx.${f}` : all))
  .replace(/this\.(\w+)\(/g, (_, n: string) => (helpers.has(n) ? `${n}(ctx, ` : `${n}(`))
  .replace(/(\w+)\(ctx, \)/g, "$1(ctx)");
if (rewritten.includes("this.")) throw new Error(`${dotted} still uses this: ${rewritten.split("\n").filter((l) => l.includes("this.")).join(" | ")}`);
const out = [...doc, sig, rewritten].join("\n");

console.log(`${dotted} -> ${target} as ${name} (${end - start + 1} lines)${write ? "" : " (dry run, pass --write)"}`);
if (write) {
  const prior = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (prior) appendFileSync(target, `\n${out}\n`);
  else writeFileSync(target, `${out}\n`);
  lines.splice(start, end - start + 1 + (lines[end + 1] === "" ? 1 : 0));
  writeFileSync(file, lines.join("\n"));
}
