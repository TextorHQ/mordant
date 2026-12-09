import type { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

export type Upstream = {
  /** The server's address, starting it if it is not running. */
  url(): Promise<string>;
  /** The agent's token, or null when `mordant connect` has not issued one. */
  token(): string | null;
};

const REVOKED = "Mordant no longer accepts this agent's grant. Run `mordant connect` again to issue a new one.";
const NOT_CONNECTED = "This agent has no grant yet. Run `mordant connect` first.";

/**
 * Speaks MCP over stdin and stdout for an agent app, and passes each message to the local server over HTTP.
 * The app starts this program itself, so nobody has to keep a server running: the first message starts one.
 */
export function serveStdio(up: Upstream, stdin: Readable = process.stdin, stdout: Writable = process.stdout) {
  const transport = new StdioServerTransport(stdin, stdout);

  const post = async (message: JSONRPCMessage, token: string) =>
    fetch(`${await up.url()}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify(message),
    });

  const forward = async (message: JSONRPCMessage): Promise<JSONRPCMessage | null> => {
    const token = up.token();
    if (!token) throw new Error(NOT_CONNECTED);
    // The server stops when it has been quiet. A refused connection means that happened between the check and the call.
    const res = await post(message, token).catch(() => post(message, token));
    if (res.status === 401) throw new Error(REVOKED);
    if (res.status === 202 || res.status === 204) return null;
    const body = await res.text();
    if (!body) return null;
    const reply = (() => { try { return JSON.parse(body) as { jsonrpc?: string; message?: string; error?: unknown }; } catch { return null; } })();
    // Anything that is not an MCP answer, such as a rate limit, is put into one so the app is not left waiting.
    if (reply?.jsonrpc !== "2.0") throw new Error(`Mordant answered ${res.status}${typeof reply?.error === "string" ? ` (${reply.error})` : ""}.`);
    return reply as JSONRPCMessage;
  };

  transport.onmessage = (message) => {
    void forward(message)
      .catch((err: unknown): JSONRPCMessage | null =>
        "id" in message && "method" in message
          ? { jsonrpc: "2.0", id: message.id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } }
          : null,
      )
      .then((reply) => (reply ? transport.send(reply) : undefined));
  };
  const closed = new Promise<void>((done) => {
    transport.onclose = done;
    stdin.once("end", () => void transport.close());
  });
  void transport.start();
  return { closed };
}
