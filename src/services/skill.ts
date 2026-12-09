import { z } from "zod";
import { sha256 } from "./crypto.js";

/**
 * A skill is procedural memory: how to do something. Mordant keeps it in the Agent Skills format
 * (agentskills.io), so the same file works in Claude, Codex, ChatGPT and any other agent that reads skills.
 * The format is a `SKILL.md`: YAML frontmatter with a `name` and a `description`, then instructions.
 */
export const SkillName = z.string().max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase letters, digits and single hyphens, such as weekly-report");

/** A skill's description is one line: what it does and when to use it. The format allows 1024 characters. */
export const SkillDescription = z.string().transform((s) => s.replace(/\s+/g, " ").trim()).pipe(z.string().min(1).max(1024));

export const SkillInput = z.object({
  name: SkillName.describe("The skill's name: lowercase words joined by hyphens. A skill you write under a name you already hold here takes the old one's place."),
  instructions: z.string().trim().min(1).max(50_000)
    .refine((s) => !s.startsWith("---"), "give only the body: the name and description go in their own fields")
    .describe("The steps to follow, in Markdown. Text only: no scripts. Keep it under about 500 lines."),
});

/** The file of a skill. JSON strings are YAML strings, so the description can hold any character. */
export function skillMd(name: string, description: string, instructions: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n`;
}

/** Where a skill's file is served over MCP, as the Skills extension sets it out: `skill://<name>/SKILL.md`. */
export const skillUri = (name: string) => `skill://${name}/SKILL.md`;
export const skillNameOf = (uri: string) => uri.match(/^skill:\/\/([^/]+)\/SKILL\.md$/)?.[1] ?? null;

/** A skill as an agent is told of it: enough to decide whether to read the file. */
export type Skill = { id: string; name: string; description: string; uri: string; recorded_at: string; digest: string; size: number };

export function skillOf(row: { id: string; name: string; description: string; recorded_at: string; file: string }): Skill {
  return {
    id: row.id, name: row.name, description: row.description, uri: skillUri(row.name), recorded_at: row.recorded_at,
    digest: `sha256:${sha256(row.file)}`, size: Buffer.byteLength(row.file),
  };
}
