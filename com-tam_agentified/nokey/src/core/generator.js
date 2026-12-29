// One generation of the model's answer under a JSON schema.
//
// WebLLM's grammar engine keeps the answer inside the schema, token by token. NoKey
// keeps the whole answer before it does anything with it: the visitor sees a reply only
// once the reply check has passed it (Requirement 4.8). The answer still streams back
// in pieces, so NoKey can show the plan and the next step while the model writes.
import { MAX_ANSWER_TOKENS } from "../engine/models.js";

/**
 * Ask the model for one answer that matches the schema, and keep all of it.
 *
 * The settings are fixed: greedy decoding (temperature 0), so the same request gives the
 * same answer; no thinking block; and at most MAX_ANSWER_TOKENS tokens.
 *
 * :param engine: The WebLLM engine.
 * :param messages: The messages to send, as [{role, content}].
 * :param schema: The JSON schema the answer must match.
 * :param onRaw: Receives the whole answer so far after each piece, or undefined. It gets
 *   the model's raw text, never a piece for the visitor.
 * :param maxTokens: The most tokens the answer may have. The warmup gives 1 to have a
 *   grammar compiled without an answer.
 * :return: A promise of {raw, usage, finishReason, seconds}: the whole answer as the
 *   model wrote it; the token counts, or null; the finish reason, such as "stop",
 *   "length" or "abort", or null; and the generation's seconds, to a tenth.
 */
export async function generate(engine, messages, schema, onRaw, maxTokens = MAX_ANSWER_TOKENS) {
  const started = performance.now();
  const chunks = await engine.chat.completions.create({
    messages: messages,
    response_format: {
      type: "json_object",
      schema: JSON.stringify(schema),
    },
    extra_body: {
      enable_thinking: false,
    },
    temperature: 0,
    max_tokens: maxTokens,
    stream: true,
    stream_options: {
      include_usage: true,
    },
  });
  let raw = "";
  let usage = null;
  let finishReason = null;
  for await (const chunk of chunks) {
    const choice = chunk.choices && chunk.choices[0];
    if (choice && choice.delta && choice.delta.content) {
      raw += choice.delta.content;
      onRaw?.(raw);
    }
    if (choice && choice.finish_reason) {
      finishReason = choice.finish_reason;
    }
    if (chunk.usage) {
      usage = chunk.usage;
    }
  }
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  return {raw: raw, usage: usage, finishReason: finishReason, seconds: seconds};
}
