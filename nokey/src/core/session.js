// One conversation with the model, as the engine's cache holds it, with no browser
// dependencies so Node tests can run it.
//
// The engine reuses its cache only when a request starts with the conversation it
// already holds. The session keeps what that takes: the model's raw answers, to send
// back in place of the runtime's copies; the page's note for each visitor message, to
// repeat it exactly; every message the cache holds, to send in place of a history the
// runtime condensed; and the primed opening, which the warmup makes while the page loads.
import { ANSWER_ROOM, CONTEXT } from "../engine/models.js";
import { Language } from "../prompt/language.js";
import { MessageConverter } from "../prompt/messages.js";

/**
 * The state of one conversation, and the plan that lets the engine reuse its cache.
 */
export class Session {
  /**
   * :param options: install()'s options, or {} until install() runs. noteFor() calls
   *   their contextNote, and the responder gives their examples to the prompt.
   */
  constructor(options = {}) {
    /**
     * install()'s options. NoKey sets them when it installs.
     */
    this.options = options;

    /**
     * The model's raw answers, sent back unchanged so the engine reuses its cache.
     */
    this.memory = new Map();

    /**
     * The note from the page each visitor message carried, by its place and text, so a
     * later request repeats it exactly and the cache still matches.
     */
    this.notes = new Map();

    /**
     * Every message the model's cache holds, ending with its last answer, and about how
     * many tokens that is.
     */
    this.transcript = [];
    this.cachedTokens = 0;

    /**
     * The primed opening: the system prompt it was made for and the model's answer. The
     * site's instructions to prime with come from this browser's last visit, or from the
     * prime file the site publishes: primeSource once it has loaded, and primeFile, the
     * promise of it.
     */
    this.prime = null;
    this.primeSource = null;
    this.primeFile = Promise.resolve(null);
  }

  /**
   * Give the page's note for a visitor message: the one it carried before, or, for a
   * new message, a fresh one from the site's contextNote option, which gets the message
   * and its language.
   *
   * :param place: The message's place among the visitor's messages, from 1.
   * :param text: The message.
   * :return: The note, or "".
   */
  noteFor(place, text) {
    const key = `${place}\u0000${text}`;
    if (this.notes.has(key)) {
      return this.notes.get(key);
    }
    let note = "";
    try {
      const make = this.options.contextNote;
      note = make ? String(make(text, Language.detect(text)) || "") : "";
    } catch {
      note = "";
    }
    this.notes.set(key, note);
    return note;
  }

  /**
   * Update what the cache holds after a step.
   *
   * :param sent: The messages the step sent.
   * :param result: The step's result from the generator.
   * :param cache: The step's cacheCheck() result.
   */
  track(sent, result, cache) {
    const tokens = result.usage ? result.usage.prompt_tokens + result.usage.completion_tokens : 0;
    this.cachedTokens = cache === "reused" ? this.cachedTokens + tokens : tokens;
    this.transcript = [...sent, {role: "assistant", content: result.raw}];
  }

  /**
   * Estimate a text's tokens, on the high side, from its length.
   *
   * :param text: The text.
   * :return: The estimate.
   */
  static estimateTokens(text) {
    return Math.ceil(String(text).length / 2.5);
  }

  /**
   * Choose the messages to send, so the engine can reuse as much of its cache as it can.
   *
   * With the primed opening, the long instructions are already read. When the runtime
   * sends a new message after earlier ones, it leaves out their tool steps; the cache
   * still holds them, so NoKey sends the cache's full conversation plus the new message,
   * as long as it fits in the context window.
   *
   * :param converted: The messages from MessageConverter.convert().
   * :return: The messages to send.
   */
  plan(converted) {
    const system = converted[0];
    let planned = converted;
    if (this.prime && this.prime.system === system.content) {
      planned = [
        system,
        {role: "user", content: this.prime.user},
        {role: "assistant", content: this.prime.raw},
        ...converted.slice(1),
      ];
    }
    const history = planned.slice(0, -1);
    const newest = planned[planned.length - 1];
    const before = this.transcript;
    if (!before.length || MessageConverter.isPrefix(history, before)) {
      return planned;
    }
    const fits = this.cachedTokens + Session.estimateTokens(newest.content) + ANSWER_ROOM <= CONTEXT;
    if (fits && MessageConverter.isCondensedFrom(history, before)) {
      return [...before, newest];
    }
    return planned;
  }

  /**
   * Tell whether this step continues the cache exactly, or where it first differs.
   *
   * :param messages: This step's messages.
   * :return: "reused", "new" or a short description of the first difference.
   */
  cacheCheck(messages) {
    const before = this.transcript;
    if (!before.length) {
      return "new";
    }
    if (messages.length !== before.length + 1) {
      return `different length: ${messages.length} after ${before.length}`;
    }
    for (let index = 0; index < before.length; index += 1) {
      const a = before[index];
      const b = messages[index];
      if (a.role !== b.role || a.content !== b.content) {
        return `message ${index} (${b.role}) differs`;
      }
    }
    return "reused";
  }

  /**
   * Forget what the model's cache held, its raw answers and the page's notes, before
   * the model is unloaded. The site's prime file stays, for the next model.
   */
  clear() {
    this.prime = null;
    this.transcript = [];
    this.cachedTokens = 0;
    this.memory.clear();
    this.notes.clear();
  }
}
