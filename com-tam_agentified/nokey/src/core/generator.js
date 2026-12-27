// One generation of the model's answer under a JSON schema, read as the model writes it.
//
// WebLLM's grammar engine keeps the answer inside the schema, token by token. The
// answer streams back in pieces, so NoKey can show the plan and the next step while
// the model writes, and pass on the reply's text as it comes.
import { MAX_ANSWER_TOKENS } from "../engine/models.js";
import { ReplyStream } from "../prompt/answer-reader.js";

/**
 * Ask the model for one answer that matches the schema, reading it as it is written.
 *
 * :param engine: The WebLLM engine.
 * :param messages: The messages to send.
 * :param schema: The JSON schema the answer must match.
 * :param onText: Receives each new piece of reply text.
 * :param onRaw: Receives the whole answer so far after each piece, or undefined.
 * :return: A promise of {raw, usage, finishReason, firstTextSeconds}.
 */
export async function generateStream(engine, messages, schema, onText, onRaw) {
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
    // Greedy decoding: the same request gives the same answer, with no random extras.
    temperature: 0,
    max_tokens: MAX_ANSWER_TOKENS,
    stream: true,
    stream_options: {
      include_usage: true,
    },
  });
  const reader = new ReplyStream();
  let raw = "";
  let usage = null;
  let finishReason = null;
  let firstTextSeconds = null;
  for await (const chunk of chunks) {
    const choice = chunk.choices && chunk.choices[0];
    if (choice && choice.delta && choice.delta.content) {
      raw += choice.delta.content;
      onRaw?.(raw);
      const piece = reader.feed(raw);
      if (piece) {
        if (firstTextSeconds === null) {
          firstTextSeconds = Math.round((performance.now() - started) / 100) / 10;
        }
        onText(piece);
      }
    }
    if (choice && choice.finish_reason) {
      finishReason = choice.finish_reason;
    }
    if (chunk.usage) {
      usage = chunk.usage;
    }
  }
  return {raw: raw, usage: usage, finishReason: finishReason, firstTextSeconds: firstTextSeconds};
}
