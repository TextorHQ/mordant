import { createInterface } from "node:readline";
import type { Readable } from "node:stream";

/**
 * Reads a child `mordant serve`'s standard output until its ready line, `{"ready":true,"url":"…"}`, and returns
 * the url. Other lines are log lines and are skipped. Rejects if the stream ends first: read the child's standard
 * error for why. Node only. Import it from `…/node`, never from the main entry, so a browser build stays clean.
 */
export function readyUrl(stdout: Readable): Promise<string> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: stdout });
    lines.on("line", (line) => {
      try {
        const msg: unknown = JSON.parse(line);
        if (msg !== null && typeof msg === "object" && (msg as { ready?: unknown }).ready === true && typeof (msg as { url?: unknown }).url === "string") {
          resolve((msg as { url: string }).url);
          lines.close();
        }
      } catch {
        // A log line, not JSON.
      }
    });
    lines.once("close", () => reject(new Error("the server's output ended before its ready line")));
  });
}
