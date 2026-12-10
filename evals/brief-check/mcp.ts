import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Connect } from "./check.js";

type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

/** Signs in to an MCP server with a bearer token. A tool's answer is the JSON in its first text block. */
export const mcpConnect = (url: string, fetch?: Fetch): Connect => async (token) => {
  const client = new Client({ name: "brief-check", version: "0.1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    ...(fetch ? { fetch } : {}),
  }));
  return {
    call: async (name, args) => {
      const out = await client.callTool({ name, arguments: args });
      const first = (out.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text ?? "";
      if (out.isError) throw new Error(first || `${name} failed`);
      return JSON.parse(first);
    },
    close: () => client.close(),
  };
};
