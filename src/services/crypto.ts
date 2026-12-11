import { createHash, randomBytes } from "node:crypto";

export const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

/** A random bearer token. Only its hash is stored. */
export function newToken(prefix: "mdt_agent" | "mdt_session") {
  const token = `${prefix}_${randomBytes(32).toString("base64url")}`;
  return { token, hash: sha256(token), display: token.slice(0, prefix.length + 7) };
}

/** JSON with sorted keys, so equal objects hash the same. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}
