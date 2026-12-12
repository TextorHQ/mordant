import { z } from "zod";
import { ChannelId } from "../encode/contracts.js";

export const ConsolidateInput = z.object({
  channel_id: ChannelId,
  replayed: z.array(z.string().uuid()).max(100).default([])
    .describe("IDs of episodes from an earlier batch that you have finished with, whether or not they held anything worth keeping."),
  limit: z.number().int().min(0).max(50).default(20),
});
export const ReplayInput = z.object({ channel_id: ChannelId, episode_id: z.string().uuid() });
export type ReplayInput = z.input<typeof ReplayInput>;
export type ConsolidateInput = z.input<typeof ConsolidateInput>;
