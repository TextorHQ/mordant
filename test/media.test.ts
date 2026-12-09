import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { BadRequest, NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { verifyLedger } from "../src/services/ledger.js";
import { fileMediaStore, memoryMediaStore, type MediaStore } from "../src/services/media.js";
import { world } from "./helpers.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;
let session = "";
/** Every file the store holds now, so a test can see that bytes are really gone. */
const held = new Set<string>();
const inner = memoryMediaStore();
const store: MediaStore = {
  async put(t, id, b) { held.add(id); await inner.put(t, id, b); },
  get: inner.get,
  async remove(t, id) { held.delete(id); await inner.remove(t, id); },
};

beforeAll(async () => {
  ctx = await createContext({ config: loadConfig({ SIGNUP: "open", MORDANT_MEDIA_MAX_MB: "1" }), inMemory: true, media: store });
  w = await world(ctx);
  session = await ctx.accounts.login("olivia@example.com", "correct horse battery");
});
afterAll(() => ctx.db.close());

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const photo = () => new Map([[0, { mime: "image/png", bytes: PNG, name: "C:\\photos\\white\u0007board.png" }]]);
const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });
const person = () => ctx.accounts.callerForPerson(w.olivia);
const image = { modality: "image", fidelity: "verbatim" } as const;

describe("a memory can hold the thing itself: a picture, a sound, a file", () => {
  let memoryId = "";
  let traceId = "";

  it("keeps a file a person sends, and shows them what it is", async () => {
    const m = await ctx.memories.remember(person(), {
      channel_id: w.ch.alice, kind: "episode", content: "Alice's whiteboard sketch of the garden beds.", traces: [image],
    }, photo());
    memoryId = m.id;
    traceId = m.trace_ids[0]!;

    const story = await ctx.memories.mindItem(mind(), m.id);
    expect(story.traces).toMatchObject([{ id: traceId, modality: "image", fidelity: "verbatim", origin: "perceived", content: null, media: { mime: "image/png", bytes: PNG.byteLength, name: "whiteboard.png" } }]);
    const file = await ctx.memories.mindMedia(mind(), m.id, traceId);
    expect(file.mime).toBe("image/png");
    expect([...file.data]).toEqual([...PNG]);

    // The memory says it holds a picture, and the ledger says how the file came, without holding it.
    const [exported] = (await ctx.memories.exportAll(w.olivia.tenantId) as { id: string; sensitive_tags: string[]; traces: { consent_ref: string }[] }[]).filter((e) => e.id === m.id);
    expect(exported!.sensitive_tags).toEqual(["image"]);
    expect(exported!.traces[0]!.consent_ref).toBe("sent by the person");
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });

  it("tells an agent a file is held, and hands it over only through the same check as recall", async () => {
    const found = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, query: "whiteboard sketch", verbatim: true });
    const item = found.items.find((i) => i.id === memoryId)!;
    expect(item.traces).toMatchObject([{ id: traceId, modality: "image", media: { mime: "image/png" } }]);

    const before = (await ctx.memories.decisions(w.olivia.tenantId, 500)).length;
    const file = await ctx.memories.media(w.caller, { channel_id: w.ch.alice, memory_id: memoryId, trace_id: traceId });
    expect([...file.data]).toEqual([...PNG]);
    const after = await ctx.memories.decisions(w.olivia.tenantId, 500) as { query: string; admitted_ids: string[] }[];
    expect(after.length).toBe(before + 1);
    expect(after.some((d) => d.query === "(file)" && d.admitted_ids.includes(memoryId))).toBe(true);
  });

  it("never hands a file to viewers who were not there", async () => {
    // Bob was not in Olivia and Alice's channel. With him among the viewers, the file is not there.
    for (const channel_id of [w.ch.bob, w.ch.group, w.ch.public]) {
      await expect(ctx.memories.media(w.caller, { channel_id, memory_id: memoryId, trace_id: traceId })).rejects.toBeInstanceOf(NotFound);
    }
    // A trace is never fetched by its id alone: under another memory it does not exist.
    const other = await ctx.memories.remember(w.caller, { channel_id: w.ch.bob, kind: "fact", content: "Bob likes tulips." });
    await expect(ctx.memories.media(w.caller, { channel_id: w.ch.bob, memory_id: other.id, trace_id: traceId })).rejects.toBeInstanceOf(NotFound);
    await expect(ctx.memories.mindMedia(mind(), other.id, traceId)).rejects.toBeInstanceOf(NotFound);
    // Another tenant's person sees nothing.
    const s = await ctx.accounts.signup({ email: "mallory@example.com", password: "correct horse battery", name: "Mallory" });
    const mallory = (await ctx.accounts.personForSession(s.sessionToken))!;
    await expect(ctx.memories.mindMedia({ id: mallory.id, tenantId: mallory.tenantId }, memoryId, traceId)).rejects.toBeInstanceOf(NotFound);
  });

  it("takes a file from an agent only when it says a person handed it over", async () => {
    const base = { channel_id: w.ch.alice, kind: "episode", content: "Alice sent a photo of the seed packets." } as const;
    await expect(ctx.memories.remember(w.caller, { ...base, traces: [image] }, photo())).rejects.toBeInstanceOf(BadRequest);
    const m = await ctx.memories.remember(w.caller, { ...base, traces: [{ ...image, consent_ref: "Alice attached it in her message of 9 Dec" }] }, photo());
    const [exported] = (await ctx.memories.exportAll(w.olivia.tenantId) as { id: string; traces: { consent_ref: string }[] }[]).filter((e) => e.id === m.id);
    expect(exported!.traces[0]!.consent_ref).toBe("Alice attached it in her message of 9 Dec");
  });

  it("refuses a file that does not fit its trace", async () => {
    const base = { channel_id: w.ch.alice, kind: "episode", content: "A thing." } as const;
    const n = held.size;
    // A file trace with no file, as an agent over MCP would send it.
    await expect(ctx.memories.remember(person(), { ...base, traces: [image] })).rejects.toThrow(/multipart/);
    // A file for a trace that holds words.
    await expect(ctx.memories.remember(person(), { ...base, traces: [{ fidelity: "verbatim", content: "words" }] }, photo())).rejects.toBeInstanceOf(BadRequest);
    // A file for no trace.
    await expect(ctx.memories.remember(person(), base, photo())).rejects.toBeInstanceOf(BadRequest);
    // The wrong kind of file, an empty one, and one over the limit.
    await expect(ctx.memories.remember(person(), { ...base, traces: [{ modality: "audio", fidelity: "verbatim" }] }, photo())).rejects.toThrow(/not audio/);
    await expect(ctx.memories.remember(person(), { ...base, traces: [image] }, new Map([[0, { mime: "image/png", bytes: new Uint8Array() }]]))).rejects.toThrow(/empty/);
    await expect(ctx.memories.remember(person(), { ...base, traces: [image] }, new Map([[0, { mime: "image/png", bytes: new Uint8Array(1024 * 1024 + 1) }]]))).rejects.toThrow(/larger/);
    // A file is the original. It is never a gist, never derived, and words about it go in the memory.
    await expect(ctx.memories.remember(person(), { ...base, traces: [{ modality: "image", fidelity: "gist" }] }, photo())).rejects.toThrow();
    await expect(ctx.memories.remember(person(), { ...base, traces: [{ modality: "image", fidelity: "verbatim", content: "a caption" }] })).rejects.toThrow();
    expect(held.size).toBe(n);
  });

  it("leaves no bytes behind when the memory is not kept", async () => {
    const n = held.size;
    await expect(ctx.memories.remember(person(), {
      channel_id: w.ch.alice, kind: "episode", content: "A photo that replaces nothing.", traces: [image],
      supersedes: "00000000-0000-4000-8000-000000000000",
    }, photo())).rejects.toBeInstanceOf(NotFound);
    expect(held.size).toBe(n);
  });

  it("erases the file when the memory is forgotten", async () => {
    expect(held.has(traceId)).toBe(true);
    await ctx.memories.forget(person(), { channel_id: w.ch.alice, id: memoryId });
    expect(held.has(traceId)).toBe(false);
    await expect(ctx.memories.mindMedia(mind(), memoryId, traceId)).rejects.toBeInstanceOf(NotFound);
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });
});

describe("files over HTTP", () => {
  const send = (token: string, memory: unknown, files: Record<string, Blob> = {}) => {
    const form = new FormData();
    form.set("memory", JSON.stringify(memory));
    for (const [name, blob] of Object.entries(files)) form.set(name, blob, "file");
    return createApp(ctx).request("/v1/memories", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  };

  it("takes a memory with its file as multipart, and serves the file so that it can never run as a page", async () => {
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: "image/svg+xml" });
    const res = await send(session, { channel_id: w.ch.private, kind: "episode", content: "A drawing and a note.", traces: [image, { modality: "audio", fidelity: "verbatim" }] },
      { "trace.0": svg, "trace.1": new Blob([PNG], { type: "audio/ogg; codecs=opus" }) });
    expect(res.status).toBe(201);
    const made = await res.json() as { id: string; trace_ids: string[] };

    const app = createApp(ctx);
    const get = (path: string, token?: string) => app.request(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const drawing = await get(`/v1/mind/${made.id}/traces/${made.trace_ids[0]}/file`, session);
    expect(drawing.status).toBe(200);
    expect(drawing.headers.get("content-type")).toBe("image/svg+xml");
    expect(drawing.headers.get("content-disposition")).toBe("attachment");
    expect(drawing.headers.get("x-content-type-options")).toBe("nosniff");
    expect(drawing.headers.get("content-security-policy")).toContain("sandbox");

    const sound = await get(`/v1/mind/${made.id}/traces/${made.trace_ids[1]}/file`, session);
    expect(sound.headers.get("content-type")).toBe("audio/ogg");
    expect(sound.headers.get("content-disposition")).toBe("inline");
    expect([...new Uint8Array(await sound.arrayBuffer())]).toEqual([...PNG]);

    // No token, no file. An agent's token reads it through its own route, in a channel it may recall in.
    expect((await get(`/v1/mind/${made.id}/traces/${made.trace_ids[1]}/file`)).status).toBe(401);
    expect((await get(`/v1/mind/${made.id}/traces/${made.trace_ids[1]}/file`, w.grant.token)).status).toBe(401);
    expect((await get(`/v1/memories/${made.id}/traces/${made.trace_ids[1]}/file?channel_id=${w.ch.private}`, w.grant.token)).status).toBe(200);
    expect((await get(`/v1/memories/${made.id}/traces/${made.trace_ids[1]}/file?channel_id=${w.ch.alice}`, w.grant.token)).status).toBe(404);
    expect((await get(`/v1/memories/${made.id}/traces/not-an-id/file`, w.grant.token)).status).toBe(404);
  });

  it("keeps the small limit for everything that is not a memory with files", async () => {
    const big = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: "image/png" });
    expect((await send(session, { channel_id: w.ch.private, kind: "episode", content: "Too big.", traces: [image] }, { "trace.0": big })).status).toBe(413);
    const json = await createApp(ctx).request("/v1/memories", {
      method: "POST", headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "episode", content: "x".repeat(1024 * 1024 + 1) }),
    });
    expect(json.status).toBe(413);
  });
});

describe("the file store on disk", () => {
  it("keeps, returns and removes a file, and names paths by ids only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mordant-media-"));
    try {
      const disk = fileMediaStore(dir);
      const tenant = "11111111-1111-4111-8111-111111111111";
      const trace = "22222222-2222-4222-8222-222222222222";
      expect(await disk.get(tenant, trace)).toBeNull();
      await disk.put(tenant, trace, PNG);
      expect([...(await disk.get(tenant, trace))!]).toEqual([...PNG]);
      await disk.remove(tenant, trace);
      expect(await disk.get(tenant, trace)).toBeNull();
      await expect(disk.put("../../etc", trace, PNG)).rejects.toThrow();
      await expect(disk.get(tenant, "../x")).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
