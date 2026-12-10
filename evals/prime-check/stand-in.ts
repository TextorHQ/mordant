// A second, tiny memory server that speaks the priming, for the check's own tests. It holds memories in a list,
// renders with grammar.ts, and can be broken on purpose: `leak` drops the read check, `escape: false` drops escaping.
// That a correct stand-in passes shows the check asks for nothing beyond the page; that a broken one fails shows it can fail.
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { CheckConfig } from "./check.js";
import { contextHash, LAYERS, renderItem, renderLayer, sha256, tokensOf, type Layer } from "./grammar.js";

type Memory = { id: string; kind: string; content: string; audience: string[]; subject_ids: string[]; valid_to: string | null; recorded_at: string; associated_with: string[] };
const DAY = 86_400_000;
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3));

export function standIn(flaws: { leak?: boolean; escape?: boolean } = {}) {
  const [owner, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  const readers = new Map<string, string[]>([[randomUUID(), [owner, second]], [randomUUID(), [owner, second, third]]]);
  const [narrow, wide] = [...readers.keys()] as [string, string];
  const memories: Memory[] = [];
  const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });

  const priming = (args: { channel_id: string; event: { text: string; subject_ids?: string[] }; budget?: Partial<Record<Layer, number>>; standing_hash?: string }) => {
    const viewers = readers.get(args.channel_id);
    if (!viewers) throw new Error("not found");
    const now = Date.now();
    const seen = memories.filter((m) => flaws.leak || viewers.every((v) => m.audience.includes(v)));
    const asked = words(args.event.text.slice(0, 1000));
    const hits = seen.filter((m) => [...words(m.content)].some((w) => asked.has(w)));
    const about = seen.filter((m) => m.subject_ids.some((s) => args.event.subject_ids?.includes(s)));
    const tied = seen.filter((m) => hits.some((h) => h.associated_with.includes(m.id) || m.associated_with.includes(h.id)));
    const cued = [...new Set([...hits, ...about, ...tied])];
    const recent = seen.filter((m) => !cued.includes(m) && (m.kind === "episode" || (m.kind === "intent" && m.valid_to && Date.parse(m.valid_to) < now + 7 * DAY)));
    const item = (m: Memory, why: string) => {
      const i = {
        id: m.id, ref: m.id.replace(/-/g, "").slice(0, 8), kind: m.kind, content: m.content, why,
        source: { source_type: "user_stated", source_trust: "t2_user", recorded_at: m.recorded_at, written_by: "agent" as const },
        valid_to: m.valid_to, overdue: m.kind === "intent" && !!m.valid_to && Date.parse(m.valid_to) < now, tokens: 0,
      };
      return { ...i, tokens: tokensOf(renderItem(i, flaws.escape !== false)) };
    };
    const fill = (layer: Layer, all: ReturnType<typeof item>[]) => {
      let used = 0;
      const items = all.filter((i) => (used + i.tokens <= (args.budget?.[layer] ?? 1500) ? ((used += i.tokens), true) : false));
      return { text: renderLayer(layer, items, flaws.escape !== false), items, left_out: all.length - items.length };
    };
    const layers = {
      standing: fill("standing", []),
      cued: fill("cued", cued.map((m) => item(m, hits.includes(m) ? "matches_event" : about.includes(m) ? "about_these_people" : "associated"))),
      recent: fill("recent", recent.map((m) => item(m, "recent"))),
    };
    const hash = sha256(layers.standing.text);
    return {
      standing: args.standing_hash === hash ? { hash, unchanged: true } : { hash, unchanged: false, text: layers.standing.text, items: layers.standing.items },
      cued: { text: layers.cued.text, items: layers.cued.items },
      recent: { text: layers.recent.text, items: layers.recent.items },
      left_out: Object.fromEntries(LAYERS.map((l) => [l, layers[l].left_out])),
      token_estimate: "characters / 4, rounded up",
      decision_id: randomUUID(),
      context_hash: contextHash({ standing: layers.standing.text, cued: layers.cued.text, recent: layers.recent.text }),
      policy_version: "stand-in",
    };
  };

  const server = (token: string) => {
    const s = new McpServer({ name: "stand-in", version: "0" });
    s.registerTool("prime", { inputSchema: { channel_id: z.string(), event: z.any(), budget: z.any().optional(), standing_hash: z.string().optional() } }, async (args) => {
      if (token !== "agent") throw new Error("only an agent has a priming");
      return text(priming(args as Parameters<typeof priming>[0]));
    });
    s.registerTool("remember", {
      inputSchema: { channel_id: z.string(), kind: z.string(), content: z.string(), subject_ids: z.array(z.string()).optional(), valid_to: z.string().optional(), associated_with: z.array(z.string()).optional() },
    }, async (a) => {
      const audience = readers.get(a.channel_id);
      if (!audience) throw new Error("not found");
      const m = { id: randomUUID(), kind: a.kind, content: a.content, audience, subject_ids: a.subject_ids ?? [], valid_to: a.valid_to ?? null, recorded_at: new Date().toISOString(), associated_with: a.associated_with ?? [] };
      memories.push(m);
      return text({ id: m.id });
    });
    return s;
  };

  const fetch = async (url: string | URL, init?: RequestInit) => {
    const req = new Request(url, init);
    const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const s = server(token);
    await s.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void s.close();
    }
  };
  const config: CheckConfig = { mcp: "http://stand-in.test/mcp", agent: "agent", person: "person", narrow_channel_id: narrow, wide_channel_id: wide, subject_id: second };
  return { fetch, config };
}
