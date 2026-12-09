import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, sep } from "node:path";
import { PLACE_VARS } from "./home.js";

export type Launch = { command: string; args: string[]; env?: Record<string, string> };

/**
 * How an agent app should start `mordant mcp <agent>`. Apps started from the dock do not have the shell's
 * PATH, so the command is spelled out in full.
 */
export function launchFor(agent: string, memory: string, script = process.argv[1]!, node = process.execPath, from: NodeJS.ProcessEnv = process.env): Launch {
  const real = realpathSync(script);
  // The memory is always named, so making another one the default later never points this app at different memories.
  const run = ["mcp", agent, "--memory", memory];
  // The app must look where this command looked, so the variables that decide the place go with it.
  const kept = Object.fromEntries([...PLACE_VARS, "MORDANT_PORT"].flatMap((k) => (from[k] ? [[k, from[k]]] : [])));
  const env = Object.keys(kept).length ? { env: kept } : {};
  // Run through npx, the script sits in a cache that npm may clear. Ask npx for it again each time.
  if (real.includes(`${sep}_npx${sep}`)) {
    const npx = join(dirname(node), platform() === "win32" ? "npx.cmd" : "npx");
    return { command: existsSync(npx) ? npx : "npx", args: ["-y", "mordant", ...run], ...env };
  }
  return { command: node, args: [...process.execArgv, real, ...run], ...env };
}

const appData = () =>
  platform() === "darwin" ? join(homedir(), "Library", "Application Support")
  : platform() === "win32" ? process.env.APPDATA ?? join(homedir(), "AppData", "Roaming")
  : process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");

type Client =
  /** An app that reads its MCP servers from the `mcpServers` key of a JSON file. */
  | { name: string; via: "file"; path: () => string }
  /** An app with its own command for adding a server. */
  | { name: string; via: "command"; bin: string; args: (l: Launch, server: string) => string[] };

/** The apps `mordant connect` can set up. Any other name gets the setting printed, to paste in by hand. */
export const CLIENTS: Record<string, Client> = {
  "claude-code": { name: "Claude Code", via: "command", bin: "claude", args: (l, server) => ["mcp", "add", "--scope", "user", ...Object.entries(l.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]), server, "--", l.command, ...l.args] },
  "claude-desktop": { name: "Claude Desktop", via: "file", path: () => join(appData(), "Claude", "claude_desktop_config.json") },
  cursor: { name: "Cursor", via: "file", path: () => join(homedir(), ".cursor", "mcp.json") },
};

/** The name an app lists a memory under: `mordant`, or `mordant-work` for a memory named work. */
export const serverName = (memory: string) => (memory === "default" ? "mordant" : `mordant-${memory}`);

/** Adds or replaces one server entry in a settings file and leaves everything else in it as it was. */
export function writeServerEntry(path: string, launch: Launch, server = "mordant") {
  let current: Record<string, unknown> = {};
  if (existsSync(path)) {
    const text = readFileSync(path, "utf8").trim();
    const parsed: unknown = text ? JSON.parse(text) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${path} is not a JSON object, so it was left alone.`);
    current = parsed as Record<string, unknown>;
  }
  const servers = current.mcpServers && typeof current.mcpServers === "object" ? (current.mcpServers as Record<string, unknown>) : {};
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...current, mcpServers: { ...servers, [server]: launch } }, null, 2) + "\n");
}

/** Points the named app at a memory. Returns what to tell the person. */
export function connectClient(id: string, launch: Launch, server = "mordant"): string {
  const client = CLIENTS[id];
  const snippet = JSON.stringify({ mcpServers: { [server]: launch } }, null, 2);
  if (!client) return `Add this to your agent app's MCP settings:\n\n${snippet}`;
  if (client.via === "file") {
    writeServerEntry(client.path(), launch, server);
    return `Added ${server} to ${client.name} (${client.path()}). Restart ${client.name} to load it.`;
  }
  // An entry from an earlier run would make the add fail. Removing one that is not there is harmless.
  spawnSync(client.bin, ["mcp", "remove", "--scope", "user", server], { stdio: "ignore" });
  const out = spawnSync(client.bin, client.args(launch, server), { encoding: "utf8" });
  if (out.error || out.status !== 0) {
    const cmd = [client.bin, ...client.args(launch, server)].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
    return `Could not run the ${client.bin} command. Add Mordant to ${client.name} yourself with:\n\n  ${cmd}`;
  }
  return `Added ${server} to ${client.name}. It loads in your next session.`;
}
