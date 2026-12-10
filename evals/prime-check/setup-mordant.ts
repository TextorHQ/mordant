// Mordant only: makes what the priming check needs, through Mordant's own API, and prints the config.
//   npm run prime:setup-mordant -- --url http://localhost:8080 --session mdt_session_... > prime-check.json
// The session must be an owner's or admin's. Use an account you can throw away: the check writes memories and does not remove them.
// Another server makes the same things its own way. README.md lists them.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import type { CheckConfig } from "./check.js";

type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export async function setupMordant(base: string, session: string, fetch: Fetch = globalThis.fetch): Promise<CheckConfig> {
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await fetch(new URL(path, base), {
      method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<Record<string, string>>;
  };
  const principal = async (kind: string, display_name: string) => (await call("POST", "/v1/principals", session, { kind, display_name })).id!;
  const reader = await principal("person", "Priming check: second reader");
  const third = await principal("person", "Priming check: third reader");
  const agentId = await principal("agent", "Priming check: agent");
  // The owner and the second reader read the narrow channel. The wide one adds a third.
  const narrow = (await call("POST", "/v1/channels", session, { name: "Priming check: narrow", kind: "group", member_ids: [reader] })).id!;
  const wide = (await call("POST", "/v1/channels", session, { name: "Priming check: wide", kind: "group", member_ids: [reader, third] })).id!;
  const agent = (await call("POST", "/v1/grants", session, { agent_id: agentId, authorization_details: { actions: ["recall", "remember"], kinds: ["episode", "fact", "intent"] } })).token!;
  // A fact the owner keeps in mind stands in every priming where the owner reads and its audience allows: one for each channel.
  const marker = `primestanding${randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!)}`;
  for (const [channel, content] of [[narrow, `The ${marker} code is kept with the narrow channel only.`], [wide, "The wide channel meets on Mondays."]] as const) {
    const { id } = await call("POST", "/v1/memories", agent, { channel_id: channel, kind: "fact", content });
    await call("PUT", `/v1/mind/${id}/kept-in-mind`, session);
  }
  return {
    mcp: new URL("/mcp", base).href, agent, narrow_channel_id: narrow, wide_channel_id: wide, subject_id: reader,
    person: session, standing_marker: marker,
  };
}

if (process.argv[1]?.endsWith("setup-mordant.ts")) {
  const { values } = parseArgs({ options: { url: { type: "string" }, session: { type: "string" } } });
  if (!values.url || !values.session) {
    console.error("usage: npm run prime:setup-mordant -- --url <server> --session <owner session token>");
    process.exit(2);
  }
  console.log(JSON.stringify(await setupMordant(values.url, values.session), null, 2));
}
