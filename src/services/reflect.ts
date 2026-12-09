import { BadRequest, type Caller } from "../domain.js";
import type { Memories, ReplayInput } from "./memory.js";
import type { Thinker } from "./thinker.js";

/**
 * Consolidation right after a ramble. The ramble stays whole as an episode. A thinker reads it once and
 * names the ideas in it, and each idea is kept as a memory of its own: built from the ramble, and tied to
 * the older memories it bears on.
 *
 * Every read and write goes through `Memories`, as the person. So the recall check, the audience rule for
 * derived memory, and the ledger hold here as they do for an agent. With no thinker this does nothing, and
 * the person's next connected agent consolidates the ramble with the `consolidate` tool.
 */
export class Reflection {
  constructor(private memories: Memories, private thinker: Thinker | null) {}

  /** Who would read a ramble, if anyone. Shown to the person before they ramble. */
  get reader() {
    return this.thinker ? { provider: this.thinker.provider, model: this.thinker.model } : null;
  }

  async reflect(caller: Caller, input: ReplayInput) {
    if (caller.agentId) throw new BadRequest("an agent consolidates with the consolidate tool");
    if (!this.thinker) return { reader: null, ideas: [] };
    const { episode, related } = await this.memories.replay(caller, input);
    const found = await this.thinker.ideas({ ramble: episode.content, related: related.map(({ kind, content }) => ({ kind, content })) });
    const ideas = [];
    for (const idea of found) {
      const tied = idea.brings_to_mind.flatMap((i) => (related[i] ? [related[i]] : []));
      const made = await this.memories.remember(caller, {
        channel_id: input.channel_id, kind: idea.kind, content: idea.content, source_type: "consolidated",
        derived_from: [episode.id], associated_with: tied.map((t) => t.id),
        // The person did not write these words. The memory says what did.
        payload: { mode: "reflection", provider: this.thinker.provider, model: this.thinker.model },
      });
      ideas.push({ id: made.id, kind: made.kind, status: made.status, content: idea.content, associated: tied });
    }
    // Replayed, whether or not it held anything worth keeping.
    await this.memories.consolidate(caller, { channel_id: input.channel_id, replayed: [episode.id], limit: 0 });
    return { reader: this.reader, ideas };
  }
}
