// One conversation with the model, as the engine's cache holds it, with no browser
// dependencies so Node tests can run it.
//
// The engine reuses its cache only when a request starts with the conversation it
// already holds. The session keeps what that takes: the model's raw answers, to send
// back in place of the runtime's copies; the page's note for each visitor message, to
// repeat it exactly; every message the cache holds, to send in place of a history the
// runtime condensed; and the primed opening, which the warmup makes while the page loads.
//
// It also keeps what NoKey learns from the conversation: the Data_Index of the lists of
// records in its Site_Data, the last reply, and the reply the visitor saw when NoKey put
// one in place of the model's. A new chat starts them again from the facts read ahead.
import { ANSWER_ROOM, CONTEXT } from "../engine/models.js";
import { DataIndex } from "../grounding/data-index.js";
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

    /**
     * The Data_Index: the lists of records in the conversation's Site_Data. absorb()
     * adds each request's tool results, and absorbReadAhead() the facts the site gives
     * NoKey to read ahead, which readAheadFacts keeps, as {source, value}, for reset().
     */
    this.index = new DataIndex();
    this.readAheadFacts = null;

    /**
     * The last turn's visitor message and reply, as {visitor, reply}, and the reply the
     * visitor saw when NoKey put it in place of the model's, or null. The responder sets
     * them, and a new chat clears them.
     */
    this.lastReply = null;
    this.correction = null;

    /**
     * The system prompt of the agent the visitor talks to, from the first request, or
     * null before it. isNewChat() looks for it.
     */
    this.chatSystem = null;

    /**
     * When the current turn started, in milliseconds, from startTurn(), or null before
     * the first request.
     */
    this.turnStartedAt = null;

    /**
     * The browser's clock and the visitor's time zone, for the date in the page's note.
     * Tests put fixed ones in their place.
     */
    this.clock = () => new Date();
    this.timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  }

  /**
   * The note that starts a chat's first visitor message when the primed opening comes
   * before it. The opening is a warm-up no visitor wrote, and a small model otherwise
   * takes it for the start of the conversation: it copied its answer or echoed the
   * visitor's question.
   */
  static NEW_CHAT_NOTE = "[Not from the visitor: a new chat starts here. The exchange above was a warm-up while the page loaded. Answer the visitor's message below from the site data above and the instructions, and call a tool only for what they do not give.]";

  /**
   * Give the page's note for a visitor message: the one it carried before, or, for a
   * new message, a fresh one: the visitor's date, then the site's contextNote option,
   * which gets the message and its language. See notedFor().
   *
   * :param place: The message's place among the visitor's messages, from 1.
   * :param text: The message.
   * :return: The note, or "".
   */
  noteFor(place, text) {
    return this.notedFor(place, text).note;
  }

  /**
   * Give the site's part of the page's note for a visitor message: what its contextNote
   * option wrote, without the visitor's date, which is no fact of the site's.
   *
   * :param place: The message's place among the visitor's messages, from 1.
   * :param text: The message.
   * :return: The site's note, or "".
   */
  siteNoteFor(place, text) {
    return this.notedFor(place, text).site;
  }

  /**
   * Make or find the page's note for a visitor message: the visitor's date from the
   * browser's clock, which sites on the Drop_In_Installer do not give, then the site's
   * contextNote. Both are made once for the message's place and text, so later requests
   * repeat the note byte for byte and the cache still matches.
   *
   * :param place: The message's place among the visitor's messages, from 1.
   * :param text: The message.
   * :return: {note, site}: the whole note, and the site's part of it.
   */
  notedFor(place, text) {
    const key = `${place}\u0000${text}`;
    if (this.notes.has(key)) {
      return this.notes.get(key);
    }
    let site = "";
    try {
      const make = this.options.contextNote;
      site = make ? String(make(text, Language.detect(text)) || "") : "";
    } catch {
      site = "";
    }
    let date = "";
    try {
      date = Session.dateNote(this.clock(), this.timeZone());
    } catch {
      date = "";
    }
    // While the index holds lists, the model reads how to pick from them right by the
    // message, the same words for every message (task 12.2).
    const lists = this.index.isEmpty() ? "" : Language.LISTS_RULE;
    const noted = {note: [date, lists, site].filter(Boolean).join(" "), site: site};
    this.notes.set(key, noted);
    return noted;
  }

  /**
   * Write the visitor's date for the page's note, so the model can turn "this weekend"
   * into dates and never searches dates in the past.
   *
   * :param now: The moment, from the browser's clock.
   * :param timeZone: The visitor's IANA time zone, such as "Asia/Ho_Chi_Minh".
   * :return: The note, such as "The visitor's date today is Tuesday 2026-12-29 (time
   *   zone Asia/Ho_Chi_Minh)."
   */
  static dateNote(now, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const part = (type) => parts.find((entry) => entry.type === type)?.value ?? "";
    return `The visitor's date today is ${part("weekday")} ${part("year")}-${part("month")}-${part("day")} (time zone ${timeZone}).`;
  }

  /**
   * Add every tool result in a request to the index, under the name of the tool that
   * returned it, from the call the result answers. A result that holds JSON brings its
   * lists of records. Any other text brings no list, only its numbers, which the reply
   * check then knows as the site's. The first request also gives the system prompt of
   * the agent the visitor talks to, for isNewChat().
   *
   * The runtime sends a turn's tool results again with each of its requests, so they
   * are added again in their order, and the newest result's list is the one kept.
   *
   * :param request: The request's JSON body.
   * :return: The lists the request's tool results brought, as DataIndex.add() gives them.
   */
  absorb(request) {
    const messages = Session.messagesOf(request);
    if (this.chatSystem === null) {
      this.chatSystem = Session.systemOf(messages);
    }
    const names = new Map();
    const lists = [];
    for (const message of messages) {
      if (message?.role === "assistant" && Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) {
          names.set(call?.id, call?.function?.name);
        }
      } else if (message?.role === "tool") {
        const source = names.get(message.tool_call_id) || message.name || "";
        lists.push(...this.index.add(source, MessageConverter.text(message.content)));
      }
    }
    return lists;
  }

  /**
   * Keep the facts the site gives NoKey to read ahead, and add their lists to the index,
   * so they are there before the first visitor message. reset() adds them again, since
   * they hold for every chat of the visit.
   *
   * :param ahead: The facts, as install()'s readAhead option gives them: {tool, note,
   *   result}. Their lists have the tool's name as their source, as the tool's own
   *   result would. result is a value, or its JSON text.
   * :return: The lists the facts brought, as DataIndex.add() gives them.
   */
  absorbReadAhead(ahead) {
    const value = typeof ahead.result === "string" ? ahead.result : JSON.stringify(ahead.result);
    this.readAheadFacts = {source: String(ahead.tool), value: value};
    return this.index.add(this.readAheadFacts.source, value);
  }

  /**
   * Tell whether a request starts a new chat, as the runtime's new chat does: it holds
   * one visitor message and no earlier answer, and it is for the agent the visitor talks
   * to. An agent that the site's agents call gets a request of the same shape in the
   * middle of a turn, with its own system prompt, and that starts no chat.
   *
   * :param request: The request's JSON body.
   * :return: True when reset() should run before the request is answered.
   */
  isNewChat(request) {
    const messages = Session.messagesOf(request);
    const visitor = messages.filter((message) => message?.role === "user").length;
    const answered = messages.some((message) => message?.role === "assistant");
    return visitor === 1 && !answered && this.isChatAgent(request);
  }

  /**
   * Keep when the current turn started, for its time budget (TurnClock). A request of
   * the agent the visitor talks to that ends with the visitor's message starts a turn;
   * every other request, after a tool's result or from another agent, is part of the
   * turn that started last.
   *
   * :param request: The request's JSON body, after absorb().
   * :param at: When the request came, in milliseconds.
   * :return: When its turn started.
   */
  startTurn(request, at) {
    const messages = Session.messagesOf(request);
    const last = messages[messages.length - 1];
    if (this.turnStartedAt === null || this.turnStartedAt === undefined
      || (last?.role === "user" && this.isChatAgent(request))) {
      this.turnStartedAt = at;
    }
    return this.turnStartedAt;
  }

  /**
   * Tell whether a request is for the agent the visitor talks to: its system prompt is
   * the one the first request gave, or no request came yet. The responder keeps the
   * last reply of this agent only, since an agent that the site's agents call answers
   * them, not the visitor.
   *
   * :param request: The request's JSON body.
   * :return: True when it is.
   */
  isChatAgent(request) {
    return this.chatSystem === null || Session.systemOf(Session.messagesOf(request)) === this.chatSystem;
  }

  /**
   * Start a new chat: forget what the conversation added, and keep what holds for every
   * chat of the visit. The index goes back to the lists of the facts read ahead. The
   * last reply, the correction, the model's raw answers and the page's notes go. The
   * primed opening, the prime file and what the engine's cache holds stay, so the new
   * chat still starts from the primed cache.
   */
  reset() {
    this.index = new DataIndex();
    if (this.readAheadFacts) {
      this.index.add(this.readAheadFacts.source, this.readAheadFacts.value);
    }
    this.lastReply = null;
    this.correction = null;
    this.memory.clear();
    this.notes.clear();
  }

  /**
   * Give a request's messages.
   *
   * :param request: The request's JSON body.
   * :return: Its messages, or [] when it has none.
   */
  static messagesOf(request) {
    return Array.isArray(request?.messages) ? request.messages : [];
  }

  /**
   * Give the text of a request's system prompt.
   *
   * :param messages: The request's messages.
   * :return: The first message's text when it is a system message, else "".
   */
  static systemOf(messages) {
    const first = messages[0];
    return first?.role === "system" ? MessageConverter.text(first.content) : "";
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
   * With the primed opening, the long instructions are already read, and the chat's
   * first visitor message starts with NEW_CHAT_NOTE, the same in every request. When the runtime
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
      const [first, ...rest] = converted.slice(1);
      const opening = first?.role === "user" ? {role: "user", content: `${Session.NEW_CHAT_NOTE}\n\n${first.content}`} : first;
      planned = [
        system,
        {role: "user", content: this.prime.user},
        {role: "assistant", content: this.prime.raw},
        ...(first ? [opening] : []),
        ...rest,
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
