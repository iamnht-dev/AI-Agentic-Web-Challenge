// The generations that answer one request: the model's answers, the lookups NoKey runs
// for it, and the guards on its replies, until NoKey has calls of the site's tools for
// the Runtime or a checked reply. The Runtime sees none of the steps in between.
//
// Each generation continues the conversation the model already holds: NoKey adds the
// model's answer and what it sends back, a lookup's result or a guard's note, so WebLLM
// reuses its cache. The generate function is given, so Node tests can play back a
// scripted model in place of WebLLM.
import { lookupReply } from "./lookup-reply.js";
import { GivenValues } from "../grounding/given-values.js";
import { Lookup } from "../grounding/lookup.js";
import { AnswerReader } from "../prompt/answer-reader.js";
import { Language } from "../prompt/language.js";
import { MessageConverter } from "../prompt/messages.js";
import { ToolPrompt } from "../prompt/tool-prompt.js";
import { Grammars } from "./grammars.js";
import { Guards } from "./guards.js";
import { TurnClock } from "./turn-clock.js";

/**
 * Runs the generations for one request, as design.md's responder steps give them.
 *
 * 1. Each generation reads the conversation so far under a grammar from Grammars.of(),
 *    a fixed small set per page: the request's site tools, nokey_lookup and a reply for
 *    the agent the visitor talks to, any tool for other agents. After a guard that
 *    needs a reply alone, or in a request that starts late in its turn (TurnClock), the
 *    grammar is the reply's.
 * 2. A call of nokey_lookup runs at once, in code, and the model gets its result and
 *    the reminder after results. At most MAX_LOOKUPS run in a request, errors included,
 *    and one runs only while a generation is left for the reply after it.
 * 3. Calls of the site's tools go to the Runtime, unless they all repeat calls made
 *    since the visitor's message: then the model gets their earlier results
 *    (Guards.repeatedResult()) with one chance to use indexed data, and after another repeat in the
 *    request, REPEATED_CALL_NOTE, still under the reply grammar.
 * 4. A reply goes through Guards.review(), after a "checking" progress event. Every
 *    reply the loop settles on, NoKey's own included, comes after such an event, and a
 *    fallback sentence after one of its own (Requirement 4.8).
 *
 * A request runs at most MAX_GENERATIONS generations, the fallback sentence and any
 * that failed included, and after its first, only those that fit in the turn's time
 * budget (TurnClock.fits()), so a guard asks again only while one is left. When the
 * grammar with nokey_lookup fails, as one that does not compile would, the request
 * goes on without the lookup. Either way, the engine is replaced first, when the loop
 * has a restart function, and any other failed generation runs again on the new engine,
 * once per request; a second failure, or one with no new engine, is for the caller.
 */
export class AnswerLoop {
  /**
   * Most generations in one request.
   */
  static MAX_GENERATIONS = 5;

  /**
   * Most lookups in one request.
   */
  static MAX_LOOKUPS = 2;

  /**
   * What a step's handler gives when the loop goes on to the next generation.
   */
  static AGAIN = Symbol("again");

  /**
   * :param session: The conversation's Session: its index, cache plan and last reply.
   * :param engine: The engine the generations run on.
   * :param generate: Runs one generation, as generator.js's generate() does.
   * :param context: The request, as Responder.contextOf() gives it: {request, tools,
   *   messages, visitor, chat, afterTool, siteNumbers, visitorNumbers}.
   * :param progress: Receives each progress event's detail.
   * :param record: Receives each generation's step, for NoKey.steps. The loop adds to
   *   the step after it is recorded, until the step's answer is settled.
   * :param stopped: Tells whether the request was aborted or its response cancelled.
   * :param restart: Replaces the engine after a generation failed on it: a function that
   *   gives a promise of a new engine. Without it, generations go on with the same one.
   * :param clock: The turn's TurnClock, or null for a turn with no time budget.
   */
  constructor({session, engine, generate, context, progress, record, stopped, restart = null, clock = null}) {
    this.session = session;
    this.engine = engine;
    this.generate = generate;
    this.context = context;
    this.progress = progress;
    this.record = record;
    this.stopped = stopped;
    this.restart = restart;
    this.clock = clock ?? new TurnClock(null);

    /**
     * The conversation the next generation reads, and "answer" for the whole answer
     * grammar or "reply" for the reply's. A request that starts late in its turn must
     * end it, so it replies at once.
     */
    this.sent = context.messages;
    this.mode = this.clock.late() ? "reply" : "answer";

    /**
     * The generations run, the results of the lookups run, the guards that asked the
     * model again, by name, and whether the grammar with nokey_lookup failed.
     */
    this.generations = 0;
    this.lookups = [];
    this.used = new Set();
    this.lookupBroken = false;

    /**
     * True once a generation that failed ran again on a new engine.
     */
    this.rerun = false;
  }

  /**
   * The generations still allowed in this request: at most MAX_GENERATIONS in all, and
   * after the first, only those that fit in the turn's time budget.
   *
   * :return: The number.
   */
  get left() {
    const count = AnswerLoop.MAX_GENERATIONS - this.generations;
    const fit = this.generations === 0 ? Math.max(this.clock.fits(), 1) : this.clock.fits();
    return Math.max(0, Math.min(count, fit));
  }

  /**
   * Run the generations until the request has its answer.
   *
   * :return: A promise of the outcome: {kind: "calls", calls, raw, usage}, with the calls
   *   for the Runtime; {kind: "reply", text, replaced, raw, usage, error}, with the
   *   checked reply, replaced true when NoKey wrote it, raw the model answer it stands
   *   for, or null, and error the engine's error when the fallback's generation failed;
   *   or null when the request stopped, so nothing more goes out.
   * :raises: The engine's error from a generation, but for the lookup grammar's.
   */
  async run() {
    while (this.left > 0) {
      // A request the Runtime gave up on, as at its time limit, gets no generation.
      if (this.stopped()) {
        return null;
      }
      const lookup = this.lookupSchema();
      const schema = Grammars.of(this.mode, this.context.tools, this.context.chat !== false, lookup !== null);
      const step = await this.generation(schema, lookup !== null);
      if (step === null) {
        return null;
      }
      if (step === AnswerLoop.AGAIN) {
        continue;
      }
      const kind = step.answer.kind;
      const outcome = kind === "lookup" ? this.lookup(step, lookup !== null && this.lookupAllowed())
        : kind === "calls" ? this.calls(step) : await this.reply(step);
      if (outcome !== AnswerLoop.AGAIN) {
        return outcome;
      }
    }
    // Each handler settles the answer once no generation is left, so this is a guard.
    return {kind: "reply", text: Guards.UNCONFIRMED, replaced: true, raw: null, usage: null, error: null};
  }

  /**
   * Give nokey_lookup's grammar for the next generation: in the whole answer grammar,
   * until the lookup grammar fails. It is there in every such generation of the page,
   * whatever the index holds and however many lookups ran, so the answer grammar's text
   * stays the same, as Grammars notes. Code decides whether a call may run
   * (lookupAllowed), and an empty index gets the lookup's error, which names no list.
   *
   * :return: The schema, from Lookup.grammar(), or null.
   */
  lookupSchema() {
    return this.mode !== "answer" || this.lookupBroken ? null : Lookup.grammar();
  }

  /**
   * Tell whether a call of nokey_lookup the grammar offered may run: fewer than
   * MAX_LOOKUPS ran, and a generation is left for the reply after it.
   *
   * :return: True when it may run.
   */
  lookupAllowed() {
    return this.lookups.length < AnswerLoop.MAX_LOOKUPS && this.left >= 1;
  }

  /**
   * Run one generation on the conversation so far, update the cache plan, and record
   * the step.
   *
   * :param schema: The grammar.
   * :param lookup: True when the grammar offers nokey_lookup: an error then turns the
   *   lookup off for the rest of the request.
   * :return: A promise of {result, answer, entry}: the generator's result, the answer
   *   AnswerReader.read() gives, and the recorded step; AGAIN after a failed lookup
   *   grammar, or after a failure when a new engine runs the generation again; or null
   *   when the request stopped.
   * :raises: The generation's error, when no new engine could start, or when a
   *   generation already ran again on a new engine in this request.
   */
  async generation(schema, lookup) {
    const sent = this.sent;
    const cache = this.session.cacheCheck(sent);
    this.generations += 1;
    let result;
    try {
      result = await this.generate(this.engine, sent, schema, this.watcher());
    } catch (error) {
      const entry = this.record(AnswerLoop.entry(sent, cache, null));
      entry.kind = "error";
      entry.error = String(error?.message ?? error);
      if (this.stopped()) {
        return null;
      }
      const usable = await this.replaceEngine(entry);
      if (this.stopped()) {
        return null;
      }
      if (!usable) {
        throw error;
      }
      // An engine that failed, as one whose GPU device was lost or whose memory the
      // grammars it kept filled, fails on every later call ("Cannot pass deleted
      // object"). A new engine runs the same generation again, once per request.
      if (entry.restarted && !this.rerun) {
        this.rerun = true;
        entry.guard = "engine-restart";
        return AnswerLoop.AGAIN;
      }
      if (lookup) {
        entry.guard = "lookup-grammar";
        this.lookupBroken = true;
        return AnswerLoop.AGAIN;
      }
      throw error;
    }
    const entry = this.record(AnswerLoop.entry(sent, cache, result));
    if (this.stopped()) {
      entry.stopped = true;
      return null;
    }
    this.session.track(sent, result, cache);
    const answer = AnswerReader.read(result.raw, this.context.tools);
    entry.kind = answer.kind;
    entry.answer = answer;
    return {result: result, answer: answer, entry: entry};
  }

  /**
   * Replace the engine after a generation failed on it, before anything runs on it
   * again: an engine whose WebAssembly aborted, as WebLLM's grammar engine does when it
   * runs out of memory, fails or hangs on every later call. The new engine holds no
   * cache, so the cache plan starts again. The step records the restart, or its error.
   *
   * :param entry: The failed generation's step.
   * :return: A promise of true when a generation can run again: on a new engine, or on
   *   the same one when the loop has no restart function; false when none could start.
   */
  async replaceEngine(entry) {
    if (this.restart === null) {
      return true;
    }
    this.session.transcript = [];
    this.session.cachedTokens = 0;
    try {
      this.engine = await this.restart();
      entry.restarted = true;
      return true;
    } catch (error) {
      entry.restartError = String(error?.message ?? error);
      return false;
    }
  }

  /**
   * Run a call of nokey_lookup, and give the model its result (Requirement 3.4). The
   * step records the call and returned records for the Evaluation_Harness.
   *
   * Only the grammar offers the lookup, so a call it did not offer, as from a scripted
   * model, gets LOOKUP_LIMIT_NOTE and the reply grammar, or UNCONFIRMED when no
   * generation is left.
   *
   * :param step: The generation, from generation().
   * :param offered: True when the grammar offered the lookup.
   * :return: AGAIN, or the outcome.
   */
  lookup({result, answer, entry}, offered) {
    if (!offered) {
      entry.guard = "lookup-limit";
      if (this.left < 1) {
        this.progress({phase: "checking"});
        entry.sent = Guards.UNCONFIRMED;
        return {kind: "reply", text: Guards.UNCONFIRMED, replaced: true, raw: result.raw, usage: result.usage, error: null};
      }
      this.again(result.raw, Guards.note(Guards.LOOKUP_LIMIT_NOTE, this.context.visitor), "reply");
      return AnswerLoop.AGAIN;
    }
    this.progress({phase: "tool", plan: AnswerReader.progressOf(result.raw).plan, tool: Lookup.NAME});
    const found = Lookup.run(this.session.index, answer.arguments);
    this.lookups.push(found);
    entry.lookup = {args: answer.arguments, ok: found.ok, names: found.names, records: found.rows};
    if (!found.ok) {
      entry.lookup.error = found.text;
    }
    // A long result is cut as a site tool's is, so it cannot push the conversation out
    // of the context window.
    const text = ToolPrompt.cut(found.text, MessageConverter.MAX_RESULT_CHARS);
    this.again(result.raw, `${text}\n\n${Language.reminder(this.context.visitor, true)}`, this.mode);
    this.progress({phase: "reading", afterTool: true});
    return AnswerLoop.AGAIN;
  }

  /**
   * Take calls of the site's tools for the Runtime. Repeated calls never go back to
   * the Runtime. A repeated read with indexed records gets one bounded lookup recovery;
   * otherwise the model receives previous results under the reply grammar. Mixed batches
   * containing previous calls are rejected with one retry. Exhausted budgets stop.
   *
   * :return: AGAIN, or the outcome.
   */
  calls({result, answer, entry}) {
    const messages = this.context.request.messages;
    if (MessageConverter.repeatsEarlierCall(messages, answer.calls)) {
      if (this.left < 1) {
        this.progress({phase: "checking"});
        entry.guard = "repeated-call-limit";
        entry.sent = Guards.UNCONFIRMED;
        return {kind: "reply", text: Guards.UNCONFIRMED, replaced: true, raw: result.raw, usage: result.usage, error: null};
      }
      const again = this.used.has("repeated-call");
      this.used.add("repeated-call");
      entry.guard = again ? "repeated-call-reply" : "repeated-call";
      // Give indexed data one bounded chance to reach the lookup. Reuse the existing
      // answer grammar: compiling another site-specific grammar can exhaust WebLLM.
      // A second repeat, a broken lookup, or a short budget still forces a reply.
      const indexedRead = answer.calls.some(call => this.session.index.lists().some(list => list.source === call.name));
      const recover = !again && !this.lookupBroken && indexedRead && this.lookups.length < AnswerLoop.MAX_LOOKUPS && this.left >= 2;
      const note = again ? Guards.note(Guards.REPEATED_CALL_NOTE, this.context.visitor)
        : Guards.repeatedResult(answer.calls, messages, this.context.visitor);
      const lists = recover ? `\n\n${Lookup.listsNote(this.session.index.lists())}\nDo not repeat the site call. Use nokey_lookup if filtering or ranking is needed, or reply from the result.` : "";
      this.again(result.raw, note + lists, recover ? "answer" : "reply");
      this.progress({phase: "reading", afterTool: true});
      return AnswerLoop.AGAIN;
    }
    // Reject mixed old/new proposals before forwarding any side effect.
    const repeated = answer.calls.filter(call => MessageConverter.repeatsEarlierCall(messages, [call]));
    if (repeated.length > 0) {
      this.progress({phase: "checking"});
      entry.guard = "partial-repeat";
      if (this.used.has("partial-repeat") || this.left < 1) {
        entry.sent = Guards.UNCONFIRMED;
        return {kind: "reply", text: Guards.UNCONFIRMED, replaced: true, raw: result.raw, usage: result.usage, error: null};
      }
      this.used.add("partial-repeat");
      const previous = JSON.stringify(repeated);
      this.again(result.raw, Guards.note(`Nothing in this batch ran. These calls already ran: ${previous}. Propose only calls not already performed for this message, or reply from existing results.`, this.context.visitor), "answer");
      return AnswerLoop.AGAIN;
    }
    const invented = this.used.has("invented-value") || this.left < 1 || typeof this.context.given !== "string" ? []
      : GivenValues.invented(answer.calls, this.context.tools, this.context.given);
    if (invented.length > 0) {
      this.used.add("invented-value");
      entry.guard = "invented-value";
      entry.invented = invented;
      this.again(result.raw, Guards.note(GivenValues.note(invented), this.context.visitor), "answer");
      this.progress({phase: "reading", afterTool: true});
      return AnswerLoop.AGAIN;
    }
    return {kind: "calls", calls: answer.calls, raw: result.raw, usage: result.usage};
  }

  /**
   * Check a reply, after a "checking" progress event, and do what Guards.review()
   * decides. The step records the guard and the check's verdict, and, when the reply
   * ends the request, the text sent.
   *
   * :param step: The generation, from generation().
   * :return: A promise of AGAIN, or of the outcome, or of null when the request stopped
   *   during the fallback's generation.
   */
  async reply({result, answer, entry}) {
    this.progress({phase: "checking"});
    const records = this.context.chat === false ? null : lookupReply(this.session.options, this.lookups);
    if (records !== null) {
      entry.guard = "lookup-records"; entry.sent = records;
      return {kind: "reply", text: records, replaced: true, records: true, raw: result.raw, usage: result.usage, error: null};
    }
    const decision = Guards.review(AnswerReader.withoutEmoji(answer.text), {
      index: this.session.index,
      lookups: this.lookups,
      siteNumbers: this.context.siteNumbers,
      visitorNumbers: this.context.visitorNumbers,
      lastReply: this.session.lastReply,
      visitor: this.context.visitor,
      chat: this.context.chat,
      used: this.used,
      left: this.left,
    });
    entry.guard = decision.guard;
    entry.verdict = decision.verdict;
    if (decision.action === "retry") {
      this.used.add(decision.guard);
      this.again(result.raw, decision.note, decision.mode);
      return AnswerLoop.AGAIN;
    }
    if (decision.action === "fallback") {
      this.again(result.raw, decision.note, "reply");
      return this.fallback();
    }
    entry.sent = decision.text;
    return {kind: "reply", text: decision.text, replaced: decision.replaced, raw: result.raw, usage: result.usage, error: null};
  }

  /**
   * Ask for the fallback sentence under its grammar, ToolPrompt.fallbackSchema(), after FALLBACK_NOTE
   * (Requirement 4.7), and take it as Guards.fallbackReply() says. When its generation
   * fails, the reply is UNCONFIRMED, and the cache plan is cleared, since what the
   * engine's cache holds is then unknown.
   *
   * :return: A promise of the outcome, or of null when the request stopped.
   */
  async fallback() {
    let step;
    try {
      step = await this.generation(Grammars.of("fallback", this.context.tools, this.context.chat !== false), false);
    } catch (error) {
      this.session.transcript = [];
      this.progress({phase: "checking"});
      return {kind: "reply", text: Guards.UNCONFIRMED, replaced: true, raw: null, usage: null, error: error};
    }
    if (step === null) {
      return null;
    }
    this.progress({phase: "checking"});
    const chosen = Guards.fallbackReply(step.answer, step.result.finishReason);
    step.entry.kind = "fallback";
    step.entry.guard = chosen.replaced ? "unconfirmed" : null;
    step.entry.sent = chosen.text;
    return {kind: "reply", text: chosen.text, replaced: chosen.replaced, raw: step.result.raw, usage: step.result.usage, error: null};
  }

  /**
   * Go on from the model's answer with a message to it: a lookup's result or a note.
   *
   * :param raw: The model's answer, as it wrote it.
   * :param text: The message after it.
   * :param mode: The grammar of the next generation: "answer" or "reply".
   */
  again(raw, text, mode) {
    this.sent = [...this.sent, {role: "assistant", content: raw}, {role: "user", content: text}];
    this.mode = mode;
  }

  /**
   * Follow one generation as the model writes it, to tell the page what it does: its
   * plan, then the tool it chose, nokey_lookup included, or "writing" for a reply. No
   * event carries reply text: the visitor sees a reply only once it is checked.
   *
   * :return: The onRaw function for the generator.
   */
  watcher() {
    const seen = {plan: "", next: null};
    return (raw) => {
      const now = AnswerReader.progressOf(raw);
      if (now.next !== null && now.next !== seen.next) {
        seen.next = now.next;
        seen.plan = now.plan;
        this.progress(now.next === "reply" ? {phase: "writing", plan: now.plan} : {phase: "tool", plan: now.plan, tool: now.next});
      } else if (seen.next === null && now.plan !== seen.plan) {
        seen.plan = now.plan;
        this.progress({phase: "planning", plan: now.plan});
      }
    };
  }
  /**
   * Make the step of one generation, for NoKey.steps.
   *
   * :param sent: The messages it read.
   * :param cache: Its Session.cacheCheck() result.
   * :param result: The generator's result, or null when the generation failed.
   * :return: {input, raw, cache, seconds, promptTokens, answerTokens, extra,
   *   finishReason, kind, answer, guard}: input is every message it read, as [{role,
   *   content}]. The loop then sets kind ("calls", "lookup", "reply", "fallback" or
   *   "error"), answer, from AnswerReader.read(), and guard, the guard that acted on
   *   it, and adds lookup ({args, ok, names, records}, and error for a failed one),
   *   verdict, from ReplyCheck.check(), sent, the reply that went out, and error.
   */
  static entry(sent, cache, result) {
    const usage = result?.usage ?? null;
    return {
      input: sent.map((message) => ({role: message.role, content: message.content})),
      raw: result ? result.raw : null,
      cache: cache,
      seconds: result?.seconds ?? null,
      promptTokens: usage ? usage.prompt_tokens ?? null : null,
      answerTokens: usage ? usage.completion_tokens ?? null : null,
      extra: usage?.extra ?? {},
      finishReason: result?.finishReason ?? null,
      kind: null,
      answer: null,
      guard: null,
    };
  }
}
