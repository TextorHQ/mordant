import { ensurePrincipal, type OwnerApi } from "./client.js";

type Channel = { id: string; name: string };
type Recalled = { items: { content: string }[] };

const ROOMS = { bob: "Sample: you and Bob", team: "Sample: the team" } as const;

/** What the sample mind holds, by the room it was said in. */
const SAID: Record<"private" | keyof typeof ROOMS, { kind: "fact" | "intent" | "episode"; content: string }[]> = {
  private: [
    { kind: "fact", content: "I write best before noon, so I keep mornings free of meetings." },
    { kind: "intent", content: "Book the dentist before the end of the month." },
  ],
  bob: [
    { kind: "fact", content: "Bob told me in confidence that he is leaving in March. He has not told the team." },
    { kind: "episode", content: "Bob asked me to look over his handover notes before he tells anyone." },
  ],
  team: [
    { kind: "fact", content: "The team ships the spring release on April 14." },
    { kind: "fact", content: "Alice owns the release checklist, and Bob owns the billing work." },
  ],
};

/**
 * Loads a small sample mind once, then asks the same question in two rooms. The answers differ because
 * of who is in each room, which is the rule Mordant exists for.
 */
export async function demo(api: OwnerApi, say: (line: string) => void = console.log) {
  const channels = await api.get<Channel[]>("/v1/channels");
  const room = (name: string) => channels.find((c) => c.name === name)?.id;
  let ids = { private: api.privateChannelId, bob: room(ROOMS.bob), team: room(ROOMS.team) };

  if (!ids.bob || !ids.team) {
    const alice = await ensurePrincipal(api, "person", "Alice (sample)");
    const bob = await ensurePrincipal(api, "person", "Bob (sample)");
    const make = async (name: string, kind: "direct" | "group", member_ids: string[]) =>
      (await api.send<{ id: string }>("/v1/channels", { name, kind, member_ids })).id;
    ids = {
      private: ids.private,
      bob: ids.bob ?? (await make(ROOMS.bob, "direct", [bob])),
      team: ids.team ?? (await make(ROOMS.team, "group", [alice, bob])),
    };
    for (const key of ["private", "bob", "team"] as const) {
      for (const memory of SAID[key]) await api.send("/v1/memories", { ...memory, channel_id: ids[key], payload: { sample: true } });
    }
    say("Loaded a sample mind: you, Alice and Bob, with six memories in three rooms.\n");
  }

  const ask = async (channel_id: string, query: string) => (await api.send<Recalled>("/v1/recall", { channel_id, query })).items.map((i) => i.content);
  const show = (lines: string[]) => say(lines.length ? lines.map((l) => `    - ${l}`).join("\n") : "    (nothing)");

  say(`Bob told you something in private. Now ask "What is Bob doing?" in two rooms.\n`);
  say(`  In "${ROOMS.bob}", where only you and Bob will see the answer:`);
  show(await ask(ids.bob!, "What is Bob doing"));
  say(`\n  In "${ROOMS.team}", where Alice will see it too:`);
  show(await ask(ids.team!, "What is Bob doing"));
  say(
    "\nThe team room never gets what Bob said in private, because Alice was not there to hear it." +
      "\nThe private room still gets what the team knows, because you and Bob were both there." +
      "\nThe check runs inside the database search, so a leaked memory never reaches the agent at all.",
  );
}
