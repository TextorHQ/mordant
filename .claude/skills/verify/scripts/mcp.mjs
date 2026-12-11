#!/usr/bin/env node
// Drive `mordant mcp <agent>` over stdio the way an agent app does, inside a sandbox.
//
//   mcp.mjs <RUN> <agent> [--memory <name>] <call>...
//
// --memory starts `mordant mcp <agent> --memory <name>`, as the launch `connect --memory <name>` writes does.
// Each <call> is one of:
//   <tool> [json-arguments]     a tools/call, e.g.  'recall {"query":"pear trees"}'   or   self
//   <method> [json-params]      any method with a slash, e.g.  tools/list   or   'resources/read {"uri":"..."}'
//
// It sends initialize and notifications/initialized first, then each call in order, waiting for each reply
// by its id (no sleeps). Replies print as JSON, one block per call; a tool's text content is parsed when it
// is JSON; tools/list prints only the tool names. Everything, in full, is appended to <evidence>/transcript.txt. Exits 1 if any reply is an error.
// The agent must be connected first (`m.sh <RUN> connect <agent>`), or every call answers "no grant yet".
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const at = argv.indexOf("--memory");
const memoryArgs = at >= 0 ? argv.splice(at, 2) : [];
const [run, agent, ...calls] = argv;
if (!run || !agent) {
  console.error("usage: mcp.mjs <RUN> <agent> [--memory <name>] <call>...");
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  execFileSync(join(here, "sandbox.sh"), ["env", run], { encoding: "utf8" }).trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const meta = Object.fromEntries(readFileSync(join(run, "sandbox.env"), "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
const transcript = join(meta.EVIDENCE, "transcript.txt");
const log = (text) => appendFileSync(transcript, text + "\n");

const child = spawn(join(meta.REPO, "node_modules/.bin/tsx"), [join(meta.REPO, "src/cli.ts"), "mcp", agent, ...memoryArgs], { env, cwd: join(run, "work"), stdio: ["pipe", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (d) => (stderr += d));
const waiting = new Map();
createInterface({ input: child.stdout }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return log(`(not JSON on stdout) ${line}`);
  }
  waiting.get(msg.id)?.(msg);
  waiting.delete(msg.id);
});

let next = 1;
const send = (method, params, timeoutMs = 60_000) => {
  const id = next++;
  const msg = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no reply to ${method} (id ${id}) in ${timeoutMs / 1000}s. stderr: ${stderr}`)), timeoutMs);
    waiting.set(id, (reply) => (clearTimeout(timer), resolve({ msg, reply })));
    child.stdin.write(JSON.stringify(msg) + "\n");
  });
};

/** A tool's text content, parsed when it is JSON, so the output reads as data rather than escaped strings. */
const readable = (reply) => {
  const content = reply.result?.content;
  if (!Array.isArray(content)) return reply;
  return { ...reply, result: { ...reply.result, content: content.map((c) => { try { return c.type === "text" ? { ...c, text: JSON.parse(c.text) } : c; } catch { return c; } }) } };
};

let failed = false;
const show = (label, { msg, reply }) => {
  if (reply.error || reply.result?.isError) failed = true;
  const out = JSON.stringify(readable(reply), null, 2);
  // The tool list is long: print the names here and keep the whole list in the transcript.
  const tools = reply.result?.tools;
  console.log(`### ${label}\n${Array.isArray(tools) ? `tools: ${tools.map((t) => t.name).join(", ")}` : out}`);
  log(`\n### mcp ${agent} -> ${JSON.stringify(msg)}\n${out}`);
};

log(`\n### $ mordant mcp ${[agent, ...memoryArgs].join(" ")}   (driven by mcp.mjs over stdio)`);
try {
  show("initialize", await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify", version: "1" } }));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  for (const call of calls) {
    const space = call.indexOf(" ");
    const [name, raw] = space < 0 ? [call, ""] : [call.slice(0, space), call.slice(space + 1).trim()];
    const args = raw ? JSON.parse(raw) : undefined;
    const r = name.includes("/") ? await send(name, args) : await send("tools/call", { name, arguments: args ?? {} });
    show(call, r);
  }
} catch (err) {
  failed = true;
  console.error(String(err));
  log(`!!! ${err}`);
}
child.stdin.end();
const code = await new Promise((done) => {
  const timer = setTimeout(() => (child.kill("SIGTERM"), done("killed after 15s")), 15_000);
  child.once("exit", (c) => (clearTimeout(timer), done(c)));
});
if (stderr) log(`--- stderr\n${stderr}`);
log(`--- mcp exit ${code}`);
process.exit(failed ? 1 : 0);
