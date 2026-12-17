// Writes the JSON Schemas of the priming's request and answer from the zod schemas Mordant itself parses and returns.
//   npm run prime:schema
// test/priming-spec.test.ts fails when the committed files differ from what this makes.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { PRIMING_VERSION, Priming, PrimeInput, PrimingItem } from "../../src/prime/contracts.js";

/** The version of docs/priming.md. Not the server's `policy_version`: see the page's "Versions". */
export const SPEC_VERSION = PRIMING_VERSION;

export const SCHEMA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/priming");

/** A harness must ignore fields it does not know, so the answer's objects stay open. */
const open = ({ jsonSchema }: { jsonSchema: Record<string, unknown> }) => {
  if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
};

/** An item is written once, under $defs, and named from the three layers. */
const named = z.registry<{ id: string }>().add(PrimingItem, { id: "item" });

export function primingSchemas(): Record<"request" | "answer", Record<string, unknown>> {
  return {
    request: {
      ...z.toJSONSchema(PrimeInput, { io: "input" }),
      title: `Priming request, ${SPEC_VERSION}`,
      description: "What a harness sends before a model turn. Defaults are filled in by the server.",
    },
    answer: {
      ...z.toJSONSchema(Priming, { io: "output", override: open, metadata: named }),
      title: `Priming answer, ${SPEC_VERSION}`,
      description: "What the memory server returns. A server may add fields; a harness must ignore fields it does not know.",
    },
  };
}

export const schemaText = (s: Record<string, unknown>) => `${JSON.stringify(s, null, 2)}\n`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await mkdir(SCHEMA_DIR, { recursive: true });
  for (const [name, schema] of Object.entries(primingSchemas())) {
    await writeFile(join(SCHEMA_DIR, `${name}.schema.json`), schemaText(schema));
  }
  console.log(`wrote ${SCHEMA_DIR}/{request,answer}.schema.json`);
}
