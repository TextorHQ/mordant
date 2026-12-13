import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { NotFound } from "../src/domain.js";
import { testContext, world } from "./helpers.js";
import { forget } from "../src/revise/forget.js";
import { reviewStory } from "../src/review/browse.js";
import { recall } from "../src/recall/recall.js";
import { remember as rememberMemory } from "../src/encode/remember.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;

beforeAll(async () => {
  ctx = await testContext();
  w = await world(ctx);
});
afterAll(() => ctx.db.close());

const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });
const remember = (channel_id: string, content: string, associated_with: string[] = []) =>
  rememberMemory(ctx, w.caller, { channel_id, kind: "fact", content, associated_with });
const linksOf = async (channel_id: string, query: string, id: string) =>
  (await recall(ctx, w.caller, { channel_id, query })).items.find((i) => i.id === id)?.associations?.map((a) => a.content);

describe("associations: memories that bring each other to mind", () => {
  it("links an idea to an older memory, and shows the link from both ends", async () => {
    const old = await remember(w.ch.alice, "Alice keeps bees.");
    const idea = await remember(w.ch.alice, "Ask Alice for honey for the fair.", [old.id]);
    expect(await linksOf(w.ch.alice, "honey fair", idea.id)).toEqual(["Alice keeps bees."]);
    expect(await linksOf(w.ch.alice, "bees", old.id)).toEqual(["Ask Alice for honey for the fair."]);
    const page = await reviewStory(ctx, mind(), old.id);
    expect(page.associated.map((a) => a.content)).toEqual(["Ask Alice for honey for the fair."]);
  });

  it("refuses a link to a memory the caller can't recall in this channel", async () => {
    const secret = await remember(w.ch.private, "Olivia is planning a surprise for Alice.");
    await expect(remember(w.ch.alice, "Something is up.", [secret.id])).rejects.toThrow(NotFound);
    await expect(remember(w.ch.alice, "Nothing is there.", ["00000000-0000-4000-8000-000000000000"])).rejects.toThrow(NotFound);
  });

  it("does not show a link where its other end may not be recalled", async () => {
    const shared = await remember(w.ch.alice, "Alice is moving to Leeds.");
    const own = await remember(w.ch.private, "Find a leaving gift.", [shared.id]);
    // Alone, the caller sees both ends.
    expect(await linksOf(w.ch.private, "leaving gift", own.id)).toEqual(["Alice is moving to Leeds."]);
    expect(await linksOf(w.ch.private, "Leeds", shared.id)).toEqual(["Find a leaving gift."]);
    // With Alice present, the private end does not exist.
    const withAlice = await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "Leeds" });
    expect(withAlice.items.find((i) => i.id === shared.id)!.associations).toEqual([]);
    expect(JSON.stringify(withAlice)).not.toContain("leaving gift");
  });

  it("writes the association ends into the recall log", async () => {
    const a = await remember(w.ch.private, "The boiler was serviced in May.");
    const b = await remember(w.ch.private, "Book the plumber again next spring.", [a.id]);
    await recall(ctx, w.caller, { channel_id: w.ch.private, query: "plumber spring" });
    const [log] = await ctx.db.query<{ admitted_ids: string[] }>("select admitted_ids from access_decision order by at desc, id desc limit 1");
    expect(log!.admitted_ids).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it("drops the link when either end is forgotten", async () => {
    const a = await remember(w.ch.private, "The spare key is under the blue pot.");
    const b = await remember(w.ch.private, "Tell the sitter about the key.", [a.id]);
    await forget(ctx, w.caller, { id: a.id, channel_id: w.ch.private });
    expect(await ctx.db.query("select 1 from memory_association where from_id = $1 or to_id = $1", [a.id])).toHaveLength(0);
    expect(await linksOf(w.ch.private, "sitter key", b.id)).toEqual([]);
  });
});
