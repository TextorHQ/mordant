import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../../src/context.js";
import { createApp } from "../../src/http/app.js";
import { testContext } from "../../test/helpers.js";
import { runChecks, type Result } from "./check.js";
import { mcpConnect } from "./mcp.js";
import { setupMordant } from "./setup-mordant.js";
import { standIn } from "./stand-in.js";

const failing = (results: Result[]) => results.filter((r) => r.status !== "pass").map((r) => `${r.promise} ${r.check}: ${r.status} (${r.detail})`);
const status = (results: Result[], promise: string, check: string) => results.find((r) => r.promise === promise && r.check.startsWith(check))?.status;

describe("the priming check against Mordant", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await testContext();
  });
  afterAll(() => ctx.db.close());

  it("passes every check, skipping none, through the Mordant-only setup and the MCP tools alone", async () => {
    const app = createApp(ctx);
    const fetch = async (url: string | URL, init?: RequestInit) => app.fetch(new Request(url, init));
    const owner = await ctx.accounts.signup({ email: "check@example.com", password: "correct horse battery", name: "Check" });
    const config = await setupMordant("http://mordant.test", owner.sessionToken, fetch);
    const results = await runChecks(mcpConnect(config.mcp, fetch), config);
    expect(failing(results)).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(15);
  }, 60_000);
});

describe("the priming check against a stand-in", () => {
  const run = async (flaws: Parameters<typeof standIn>[0]) => {
    const s = standIn(flaws);
    return runChecks(mcpConnect(s.config.mcp, s.fetch), s.config);
  };

  it("passes a correct stand-in, so it asks for nothing beyond the page", async () => {
    const results = await run({});
    // The stand-in has no standing layer, and its refs are always eight characters, which the page allows.
    expect(failing(results)).toEqual(["M1 standing in the narrow channel: skip (no standing_marker given)"]);
  });

  it("fails a server that leaks, in every way it selects", async () => {
    const results = await run({ leak: true });
    for (const check of ["selected by the event's words", "selected by the people it is about", "selected as recent work", "selected as falling due soon", "selected by association"]) {
      expect(status(results, "M1", check), check).toBe("fail");
    }
    expect(status(results, "M3", "left_out")).toBe("fail");
    expect(status(results, "M4", "a memory cannot break")).toBe("pass");
  });

  it("fails a server that does not escape", async () => {
    const results = await run({ escape: false });
    expect(status(results, "M4", "a memory cannot break")).toBe("fail");
    expect(status(results, "M4", "every layer")).toBe("fail");
    expect(results.filter((r) => r.promise === "M1").every((r) => r.status !== "fail")).toBe(true);
  });
});
