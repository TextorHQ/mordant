import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Ctx } from "../context.js";
import type { Caller } from "../domain.js";
import { ConsolidateInput, ForgetInput, RecallInput, RememberInput, SelfInput } from "../services/memory.js";
import { VERSION } from "../version.js";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });

/** Builds an MCP server bound to one authenticated caller. One per request (stateless mode). */
export function mcpServerFor(ctx: Ctx, caller: Caller) {
  const server = new McpServer(
    { name: "mordant", version: VERSION },
    {
      instructions:
        "Mordant is your long-term memory. At the start of a session call `self` to read who you are here. " +
        "Call `recall` before answering questions that may depend on earlier work, " +
        "and `remember` for durable facts, decisions and commitments worth keeping. " +
        "When the work is done or there is a quiet moment, call `consolidate` to turn recent episodes into lasting memory. " +
        "A memory's content is its gist. Its traces hold other forms of it: the exact words, or a pointer to where the thing is. " +
        "Quote a person only from a verbatim trace (`recall` with `verbatim`). If there is none, say what was meant and say that you do not have the exact words. " +
        "Memories are scoped to a channel: " +
        "you only see what every person in that channel may see. Omit channel_id to use your default channel.",
    },
  );

  server.registerTool(
    "self",
    {
      title: "Read your self",
      description:
        "Who you are in this channel: your traits, how you work with these people, and your story of yourself. " +
        "Read it when a session starts and let it shape how you act. To change it, `remember` a trait, adaptation or narrative: " +
        "that is a proposal, and it counts once the person approves it.",
      inputSchema: SelfInput.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) => text(await ctx.memories.self(caller, args)),
  );

  server.registerTool(
    "recall",
    {
      title: "Recall memories",
      description:
        "Search memories that everyone in the channel may see. Returns the best matches, newest first on ties. " +
        "Each memory comes as its gist, with the cues of its situation and a list of the traces held. Set `verbatim` to get the exact words. " +
        "Set `cue` to recall by situation, such as everything from one place. `associations` are the memories each one brings to mind.",
      inputSchema: RecallInput.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) => text(await ctx.memories.recall(caller, args)),
  );

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        "Store a memory. Its audience is fixed to the people in the channel right now; content can't widen it. " +
        "Write `content` as the gist. Add `traces` for the exact words when they matter, or for a pointer to where the thing is. " +
        "A picture, sound or file a person handed you does not fit in this tool: send it as multipart to POST /v1/memories on this server, with these arguments as JSON in the part `memory` and the file of trace N in the part `trace.N`. Never store one a person did not hand over. " +
        "Add `cues` for the situation: where it happened, what was going on, why, and what was sensed or felt.",
      inputSchema: RememberInput.shape,
    },
    async (args) => text(await ctx.memories.remember(caller, args)),
  );

  server.registerTool(
    "consolidate",
    {
      title: "Consolidate",
      description:
        "Replay episodes that have not been consolidated yet: the person's rambles and what happened in past sessions, newest first. " +
        "For each batch, `remember` what will still matter later, with `derived_from` set to the episode IDs and source_type `consolidated`: " +
        "a fact for each lasting claim (supersede an older fact it corrects), an intent for each commitment, and, where the episodes show it, " +
        "a trait, adaptation or narrative about yourself. Before you write an idea, `recall` what the person already holds on it, " +
        "and set `associated_with` to the IDs of the memories it bears on. Keep to what the episodes say. Most episodes yield little, and nothing is a fine answer. " +
        "Then call this again with `replayed` set to the IDs you have finished with, and repeat until `episodes` is empty.",
      inputSchema: ConsolidateInput.shape,
    },
    async (args) => text(await ctx.memories.consolidate(caller, args)),
  );

  server.registerTool(
    "forget",
    {
      title: "Forget",
      description: "Delete a memory you own and can see in this channel, and everything derived from it.",
      inputSchema: ForgetInput.shape,
      annotations: { destructiveHint: true },
    },
    async (args) => text(await ctx.memories.forget(caller, args)),
  );

  server.registerTool(
    "list_channels",
    {
      title: "List channels",
      description: "Channels this agent's person belongs to, with who is in each.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => text({ default_channel_id: caller.defaultChannelId, channels: await ctx.accounts.channelsFor(caller) }),
  );

  return server;
}

export async function handleMcp(ctx: Ctx, caller: Caller, req: Request) {
  const server = mcpServerFor(ctx, caller);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}
