// Mordant only: makes what the brief check needs, through Mordant's own API, and prints the config.
//   npm run brief:setup-mordant -- --url http://localhost:8080 --session mdt_session_... > brief-check.json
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
  const reader = await principal("person", "Brief check: second reader");
  const third = await principal("person", "Brief check: third reader");
  const agent = await principal("agent", "Brief check: hand");
  // The owner and the second reader read the narrow channel. The wide one adds a third.
  const narrow = (await call("POST", "/v1/channels", session, { name: "Brief check: narrow", kind: "group", member_ids: [reader] })).id!;
  const wide = (await call("POST", "/v1/channels", session, { name: "Brief check: wide", kind: "group", member_ids: [reader, third] })).id!;
  const hand = (await call("POST", "/v1/grants", session, { agent_id: agent, authorization_details: { actions: ["recall", "remember"], kinds: ["episode", "fact", "intent"] } })).token!;
  // A fact the owner keeps in mind stands in every brief where the owner reads and its audience allows: one for each channel.
  const marker = `brfstanding${randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!)}`;
  for (const [channel, content] of [[narrow, `The ${marker} code is kept with the narrow channel only.`], [wide, "The wide channel meets on Mondays."]] as const) {
    const { id } = await call("POST", "/v1/memories", hand, { channel_id: channel, kind: "fact", content });
    await call("PUT", `/v1/mind/${id}/kept-in-mind`, session);
  }
  return {
    mcp: new URL("/mcp", base).href, hand, narrow_channel_id: narrow, wide_channel_id: wide, subject_id: reader,
    person: session, standing_marker: marker,
  };
}

if (process.argv[1]?.endsWith("setup-mordant.ts")) {
  const { values } = parseArgs({ options: { url: { type: "string" }, session: { type: "string" } } });
  if (!values.url || !values.session) {
    console.error("usage: npm run brief:setup-mordant -- --url <server> --session <owner session token>");
    process.exit(2);
  }
  console.log(JSON.stringify(await setupMordant(values.url, values.session), null, 2));
}
