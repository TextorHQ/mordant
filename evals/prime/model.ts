import Anthropic from "@anthropic-ai/sdk";

/** One content block, as the Messages API shapes it: text, tool_use, tool_result, or a block the API needs sent back as it came. */
export type Block = { type: string; [key: string]: unknown };
export type Msg = { role: "user" | "assistant"; content: string | Block[] };

export type ToolDef = { name: string; description: string; input_schema: object };

export type ModelRequest = {
  system: { text: string; cache?: boolean }[];
  messages: Msg[];
  tools: ToolDef[];
  max_tokens: number;
};

export type ModelTurn = {
  text: string;
  tool_calls: { id: string; name: string; input: unknown }[];
  /** The assistant message to send back with the tool results. Thinking blocks stay in it, as the API needs. */
  content: Block[];
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
  /** From the call starting to the first word of text. Null when the turn held no text. */
  ms_to_first_text: number | null;
  ms_total: number;
  stop_reason?: string;
};

/** The one seam to a language model. */
export interface Model {
  name: string;
  /** What the final answer is scored from: a real model's words, or an echo of what a scripted model was shown. */
  answer_scored: "model" | "echo";
  turn(req: ModelRequest): Promise<ModelTurn>;
}

const tokens = (chars: number) => Math.ceil(chars / 4);

/**
 * A real model, through the Anthropic SDK. It streams, so the time to the first word is the model's own.
 * Thinking, effort and sampling are left at the model's defaults, and no refusal fallback is set: a fallback would
 * swap the model that is being measured. A refusal comes back as a turn with no text and stop_reason "refusal".
 */
export function anthropicModel(modelId: string, client: Anthropic = new Anthropic({ timeout: 180_000 })): Model {
  return {
    name: `anthropic:${modelId}`,
    answer_scored: "model",
    async turn(req) {
      const started = performance.now();
      let first: number | null = null;
      const stream = client.messages.stream({
        model: modelId,
        max_tokens: req.max_tokens,
        system: req.system.map((b) => ({ type: "text" as const, text: b.text, ...(b.cache ? { cache_control: { type: "ephemeral" as const } } : {}) })),
        messages: req.messages as Anthropic.MessageParam[],
        ...(req.tools.length ? { tools: req.tools as Anthropic.Tool[] } : {}),
      });
      stream.on("text", () => { first ??= performance.now() - started; });
      const message = await stream.finalMessage();
      const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      return {
        text,
        tool_calls: message.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])),
        content: message.content as unknown as Block[],
        usage: {
          input_tokens: message.usage.input_tokens,
          output_tokens: message.usage.output_tokens,
          cache_read_input_tokens: message.usage.cache_read_input_tokens ?? 0,
          cache_creation_input_tokens: message.usage.cache_creation_input_tokens ?? 0,
        },
        ms_to_first_text: text ? first : null,
        ms_total: performance.now() - started,
        stop_reason: message.stop_reason ?? undefined,
      };
    },
  };
}

const textOf = (content: string | Block[]) => (typeof content === "string" ? content : content.map((b) => (b.type === "text" ? String(b.text) : "")).join(""));
const resultsOf = (msgs: Msg[]) =>
  msgs.flatMap((m) => (typeof m.content === "string" || m.role !== "user" ? [] : m.content.filter((b) => b.type === "tool_result")));
const toolText = (b: Block) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content));

/**
 * A model with no network, for tests and the baseline. Its answer is an echo: the system text and every tool result it was
 * shown, joined. So a run scores what reached the model, not how well a model used it. Tokens are estimates (characters / 4),
 * cache numbers are zero, and the time is only the harness's own, so none of them says anything about a real model.
 *
 * - diligent: with Mordant's tools it reads who it is and its skills in one turn, then reads every skill listed and recalls
 *   with the event as the query, then answers. With a priming it answers at once.
 * - lazy: never calls a tool.
 */
export function scriptedModel(kind: "diligent" | "lazy"): Model {
  let seq = 0;
  return {
    name: `scripted:${kind}`,
    answer_scored: "echo",
    async turn(req) {
      const results = resultsOf(req.messages);
      const has = (name: string) => req.tools.some((t) => t.name === name);
      const event = textOf(req.messages[0]!.content);
      const calls: { name: string; input: unknown }[] = [];
      if (kind === "diligent" && has("self")) {
        if (!results.length) calls.push({ name: "self", input: {} }, { name: "skills", input: {} });
        else if (results.length === 2) {
          const listed = JSON.parse(toolText(results[1]!)) as { skills?: { name: string }[] };
          for (const s of listed.skills ?? []) if (has("skill")) calls.push({ name: "skill", input: { name: s.name } });
          calls.push({ name: "recall", input: { query: event } });
        }
      }
      const tool_calls = calls.map((c) => ({ id: `toolu_scripted_${seq++}`, ...c }));
      const text = tool_calls.length ? "" : [...req.system.map((b) => b.text), ...results.map(toolText)].join("\n\n");
      const chars = JSON.stringify([req.system, req.messages, req.tools]).length;
      const out = text.length + JSON.stringify(tool_calls).length;
      return {
        text,
        tool_calls,
        content: [...(text ? [{ type: "text", text }] : []), ...tool_calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input }))],
        usage: { input_tokens: tokens(chars), output_tokens: tokens(out), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        ms_to_first_text: text ? 0 : null,
        ms_total: 0,
      };
    },
  };
}

/** `scripted:diligent`, `scripted:lazy` or `anthropic:<model id>`. */
export function modelFor(spec: string): Model {
  const [kind, ...rest] = spec.split(":");
  const id = rest.join(":");
  if (kind === "scripted" && (id === "diligent" || id === "lazy")) return scriptedModel(id);
  if (kind === "anthropic" && id) return anthropicModel(id);
  throw new Error(`unknown model "${spec}": use scripted:diligent, scripted:lazy or anthropic:<model id>`);
}
