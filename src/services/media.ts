import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** A file a person handed over, as it arrives. */
export type MediaFile = { mime: string; bytes: Uint8Array; name?: string };

/** What a trace row says about its file. The bytes are in the store, under the trace's id. */
export type MediaInfo = { mime: string; bytes: number; sha256: string; name?: string };

/**
 * Where media bytes are kept. One file for each trace, under the trace's id, so no two traces share bytes
 * and forgetting one erases exactly its own. Nothing reads the store by itself: every read first passes
 * the memory's visibility check.
 */
export type MediaStore = {
  put(tenantId: string, traceId: string, bytes: Uint8Array): Promise<void>;
  get(tenantId: string, traceId: string): Promise<Uint8Array | null>;
  remove(tenantId: string, traceId: string): Promise<void>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Files on disk, one directory for each tenant. */
export function fileMediaStore(dir: string): MediaStore {
  const path = (tenantId: string, traceId: string) => {
    // Both ids are made by the database. This check keeps anything else from naming a path.
    if (!UUID.test(tenantId) || !UUID.test(traceId)) throw new Error("media is stored under ids only");
    return join(dir, tenantId, traceId);
  };
  return {
    async put(tenantId, traceId, bytes) {
      const p = path(tenantId, traceId);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, bytes);
    },
    async get(tenantId, traceId) {
      try {
        return new Uint8Array(await readFile(path(tenantId, traceId)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async remove(tenantId, traceId) {
      await rm(path(tenantId, traceId), { force: true });
    },
  };
}

/** Kept in memory. For tests and for a server that runs without a data directory. */
export function memoryMediaStore(): MediaStore {
  const held = new Map<string, Uint8Array>();
  const key = (tenantId: string, traceId: string) => `${tenantId}/${traceId}`;
  return {
    async put(tenantId, traceId, bytes) { held.set(key(tenantId, traceId), bytes); },
    async get(tenantId, traceId) { return held.get(key(tenantId, traceId)) ?? null; },
    async remove(tenantId, traceId) { held.delete(key(tenantId, traceId)); },
  };
}

/** The kinds of file each modality takes. A document can be any file. */
const TAKES: Record<string, (mime: string) => boolean> = {
  image: (m) => m.startsWith("image/"),
  audio: (m) => m.startsWith("audio/"),
  video: (m) => m.startsWith("video/"),
  screen: (m) => m.startsWith("image/") || m.startsWith("video/"),
  document: () => true,
};

/** Whether a file of this type can be a trace of this modality. Text is never a file. */
export function takes(modality: string, mime: string): boolean {
  return TAKES[modality]?.(mime) ?? false;
}

/** A file's own name, as a person would read it: no path, no control characters, not too long. Undefined when it has none. */
export function plainName(raw: string | undefined): string | undefined {
  const name = (raw ?? "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return name || undefined;
}

/** A type as `type/subtype`, lower case, with no parameters. Anything else is an unnamed file. */
export function plainMime(raw: string | undefined): string {
  const m = (raw ?? "").split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(m) ? m : "application/octet-stream";
}
