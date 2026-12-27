// The model's raw answers, kept for cache reuse, with no browser dependencies so Node
// tests can run it.
//
// The runtime sends back each earlier answer as tool calls or reply text. When NoKey
// sends the model its own raw answer in their place, the conversation matches the one
// the engine already holds, and the engine reuses its cache.
import { AnswerReader } from "../prompt/answer-reader.js";
import { EventStream } from "./event-stream.js";

/**
 * Remembers the model's raw answers, so the next step can send them back unchanged.
 */
export class AnswerMemory {
  /**
   * Most answers kept; the oldest go first.
   */
  static LIMIT = 200;

  /**
   * The key for an answer that called tools: its first call's id.
   *
   * :param id: The tool call id.
   * :return: The key.
   */
  static callKey(id) {
    return `call:${id}`;
  }

  /**
   * The key for an answer that replied with text.
   *
   * :param text: The reply's text.
   * :return: The key.
   */
  static replyKey(text) {
    // The visitor gets the reply without emoji, and the runtime sends that text back.
    return `reply:${AnswerReader.withoutEmoji(text).replace(/\s+/g, " ").trim()}`;
  }

  /**
   * Remember one answer.
   *
   * :param memory: The Map of raw answers.
   * :param answer: The answer from AnswerReader.read().
   * :param completionId: The id EventStream.encode() gives the answer.
   * :param raw: The model's text, as it wrote it.
   */
  static remember(memory, answer, completionId, raw) {
    const key = answer.kind === "calls"
      ? AnswerMemory.callKey(EventStream.callId(completionId, 0))
      : AnswerMemory.replyKey(answer.text);
    memory.set(key, raw);
    while (memory.size > AnswerMemory.LIMIT) {
      memory.delete(memory.keys().next().value);
    }
  }
}
