import { z } from "zod";
import { ChannelId } from "../encode/contracts.js";

/** Free-text reasons end up in the ledger: bounded, with control characters removed. */
export const Reason = z.string().max(500).transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " "));

export const ForgetInput = z.object({
  id: z.string().uuid(),
  channel_id: ChannelId,
  reason: Reason.optional(),
});
export type ForgetInput = z.input<typeof ForgetInput>;
