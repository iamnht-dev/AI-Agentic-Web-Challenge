// Answers one chat-completions request with the model, as an OpenAI-compatible stream
// of server-sent events.
//
// A request NoKey cannot answer gets a refusal, and one that comes while the model is
// not ready gets a reply that says what to do. Otherwise AnswerLoop runs the model's
// generations for the request: its lookups, the guards and the reply check. Nothing
// goes to the Runtime before the answer is settled (Requirement 4.8): then calls of the
// site's tools go at once, or the checked reply goes in short pieces, about 400
// characters a second, so the chat types it out (Requirement 6.3).
import { MODELS } from "../engine/models.js";
import { GivenValues } from "../grounding/given-values.js";
import { MessageConverter } from "../prompt/messages.js";
import { ToolPrompt } from "../prompt/tool-prompt.js";
import { AnswerMemory } from "../protocol/answer-memory.js";
import { EventStream } from "../protocol/event-stream.js";
import { Status } from "../ui/status.js";
import { GenerationDeadline } from "./generation-deadline.js";
import { AnswerLoop } from "./answer-loop.js";
import * as Generator from "./generator.js";
import { Guards } from "./guards.js";
import { Session } from "./session.js";
import { TurnClock } from "./turn-clock.js";
import { rememberPrompt } from "./warmup.js";

/**
 * Answers chat-completions requests, one at a time, with the model in the browser.
 */
export class Responder {
  /**
   * :param session: The conversation's Session.
   * :param engine: A function that gives the engine in use, or null while none is loaded.
   * :param model: A function that gives the id of the model in use.
   * :param notReady: A function that gives what the assistant says while the model is
   *   not ready, in place of an answer.
   * :param readyText: A function that gives the status line once the model is ready.
   * :param failed: Receives the message of an error the engine raised during an answer.
   * :param status: Where the state and the progress go: Status, unless a test gives
   *   another with the same setState(), busy() and progress().
   * :param generate: Runs one generation, as generator.js's generate() does, unless a
   *   test gives another, such as a scripted model.
   * :param sleep: Waits a number of milliseconds between a reply's pieces:
   *   Responder.sleep(), unless a test gives another.
   * :param hidden: Tells whether the page is hidden: Responder.hidden(), unless a test
   *   gives another. A hidden page gets the reply's pieces with no pause.
   * :param restart: Replaces the engine after a generation failed on it, as AnswerLoop
   *   does: a function that gives a promise of the new engine, which engine() then
   *   gives. Without it, generations go on with the same engine.
   * :param now: The clock of the turns' time budget (TurnClock): a function that gives
   *   the time in milliseconds, performance.now() unless a test gives another.
   */
  constructor({session, engine, model, notReady, readyText, failed = () => {}, status = Status,
    generate = Generator.generate, sleep = Responder.sleep, hidden = Responder.hidden, restart = null,
    now = () => performance.now(), abandoned = () => {}, timers = globalThis}) {
    this.session = session;
    this.engine = engine;
    this.restart = restart;
    this.now = now;
    this.abandoned = abandoned;
    this.timers = timers;
    this.model = model;
    this.notReady = notReady;
    this.readyText = readyText;
    this.failed = failed;
    this.status = status;
    this.generate = generate;
    this.sleep = sleep;
    this.hidden = hidden;

    /**
     * Counts for measurements: the requests answered, the last answer's seconds, and the
     * requests whose repeated calls the model was asked to replace.
     */
    this.stats = {
      requests: 0,
      lastSeconds: 0,
      repeats: 0,
    };

    /**
     * Every generation in this tab, oldest first, as AnswerLoop.entry() describes it,
     * for measurements. It is NoKey.steps, which the Evaluation_Harness reads by place.
     */
    this.steps = [];

    /**
     * The number of answers started, which makes each answer's id unique.
     */
    this.serial = 0;
  }

  /**
   * Wait, between two pieces of a reply.
   *
   * :param ms: The milliseconds.
   * :return: A promise that settles once they have passed.
   */
  static sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Tell whether the page is hidden. Browsers run a hidden page's timers about once a
   * second, which would slow a reply that no one sees to a piece a second.
   *
   * :return: True when the page is hidden.
   */
  static hidden() {
    return typeof document !== "undefined" && document.hidden === true;
  }

  /**
   * Make a plain-text refusal. The runtime shows a publisher-funded router's text/plain
   * message to the visitor as it is, so it says what to do.
   *
   * :param text: The message for the visitor.
   * :return: The response.
   */
  static refusal(text) {
    return new Response(text, {
      status: 503,
      headers: {"Content-Type": "text/plain; charset=utf-8"},
    });
  }

  /**
   * Make a response with a complete answer, for answers that need no model.
   *
   * :param answer: {kind: "reply", text}.
   * :return: The response.
   */
  static stream(answer) {
    const events = EventStream.encode(answer, "nokey/not-ready", `nokey-${Date.now()}`, null);
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const event of events) {
          controller.enqueue(encoder.encode(event));
        }
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "X-Nsdeploy-LLM-Route": "nokey-on-device",
      },
    });
  }

  /**
   * Pair a response with an answer that is already complete.
   *
   * :param response: The response.
   * :return: {response, done}, with done already settled.
   */
  static finished(response) {
    return {response: response, done: Promise.resolve()};
  }

  /**
   * Start answering one chat-completions request as the router hands it over: refuse it
   * when this browser has no WebGPU or its body is not JSON, else pass it to respond().
   *
   * :param init: fetch()'s second argument, with the request's JSON body and signal.
   * :param receivedAt: When the router received the request, on the clock's time, or
   *   undefined for now.
   * :return: A promise of {response, done}, as respond() gives.
   */
  chat(init, receivedAt) {
    if (!navigator.gpu) {
      return Promise.resolve(Responder.finished(Responder.refusal("This browser can't run an AI model on its own: it has no WebGPU. Use a recent Chrome or Edge on a computer.")));
    }
    let request = null;
    try {
      request = JSON.parse(init && init.body ? init.body : "{}");
    } catch {
      return Promise.resolve(Responder.finished(Responder.refusal("NoKey could not read this request.")));
    }
    return this.respond(request, init && init.signal, receivedAt);
  }

  /**
   * Start answering one chat-completions request with the local model.
   *
   * :param request: The request's JSON body.
   * :param signal: The request's abort signal, or undefined. When it aborts, as when
   *   the visitor starts a new chat, the generation stops and nothing more goes out.
   * :param receivedAt: When the router received the request, on the clock's time, or
   *   undefined for now. A request with the visitor's message starts the turn's time
   *   budget (Session.startTurn()).
   * :return: A promise of {response, done}: the streamed response, and a promise that
   *   settles when the answer is complete.
   */
  async respond(request, signal, receivedAt) {
    // A new chat starts again from the facts read ahead; then this request's tool
    // results join the Data_Index.
    if (this.session.isNewChat(request)) {
      this.session.reset();
    }
    this.session.absorb(request);
    const turnStartedAt = this.session.startTurn(request, Number.isFinite(receivedAt) ? receivedAt : this.now());
    if (!this.engine()) {
      return Responder.finished(Responder.stream({kind: "reply", text: this.notReady()}));
    }
    rememberPrompt(request, this.model());
    const context = this.contextOf(request);
    let output = null;
    const body = new ReadableStream({
      start(controller) {
        output = Responder.output(controller);
      },
      cancel: () => {
        output.cancelled = true;
        output.onCancel?.();
      },
    });
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "X-Nsdeploy-LLM-Route": "nokey-on-device",
      },
    });
    context.turnStartedAt = turnStartedAt;
    return {response: response, done: this.answer(context, output, signal)};
  }

  /**
   * Read what answering a request needs, once its tool results are in the index.
   *
   * :param request: The request's JSON body.
   * :return: {request, tools, messages, visitor, chat, afterTool, siteNumbers,
   *   visitorNumbers, given}: the request; the tools from ToolPrompt.usableTools(); the
   *   messages from Session.plan(); the visitor's latest message, or ""; whether the
   *   request is for the agent the visitor talks to; whether it ends with a tool result;
   *   the numbers that Guards.siteNumbers() and Guards.visitorNumbers() give; and the
   *   words, from GivenValues.keys(), of the request's visitor and tool messages, the
   *   page's notes and the facts read ahead.
   */
  contextOf(request) {
    const tools = ToolPrompt.usableTools(request.tools);
    const notes = [];
    const pageNotes = [];
    // The reply check knows the numbers of the site's notes, not those of the date.
    const noteFor = (place, text) => {
      notes.push(this.session.siteNoteFor(place, text));
      pageNotes.push(this.session.noteFor(place, text));
      return pageNotes[pageNotes.length - 1];
    };
    const converted = MessageConverter.convert(request.messages, tools, this.session.memory, noteFor, this.session.options.examples);
    const list = Session.messagesOf(request);
    const visitors = list.filter((message) => message?.role === "user");
    // What the visitor, the site's data and the page gave, for the values of site tool
    // calls. The site's instructions give none: their common words, such as
    // "cancellation", let made-up codes pass.
    const given = list.filter((message) => ["user", "tool"].includes(message?.role))
      .map((message) => MessageConverter.text(message.content));
    return {
      request: request,
      tools: tools,
      messages: this.session.plan(converted),
      visitor: visitors.length > 0 ? MessageConverter.text(visitors[visitors.length - 1].content) : "",
      chat: this.session.isChatAgent(request),
      afterTool: list.length > 0 && list[list.length - 1]?.role === "tool",
      siteNumbers: Guards.siteNumbers(list, notes, this.session.index),
      visitorNumbers: Guards.visitorNumbers(list),
      given: GivenValues.keys([...given, ...pageNotes, this.session.readAheadFacts?.value ?? ""]),
    };
  }

  /**
   * Wrap a response stream's controller as the answer's output.
   *
   * :param controller: The stream's controller.
   * :return: {write(events), close(), open, cancelled}: write() sends events while the
   *   stream is open, and close() ends it once. respond() sets cancelled when the reader
   *   cancels the stream. A test can give answer() any object with write() and close().
   */
  static output(controller) {
    const encoder = new TextEncoder();
    return {
      open: true,
      cancelled: false,
      write(events) {
        if (!this.open) {
          return;
        }
        try {
          for (const event of events) {
            controller.enqueue(encoder.encode(event));
          }
        } catch {
          this.open = false;
        }
      },
      close() {
        if (this.open) {
          this.open = false;
          try {
            controller.close();
          } catch {
            // The reader already went away.
          }
        }
      },
    };
  }

  /**
   * Run the model for one request, then write its answer: the calls, or the checked
   * reply in pieces. Progress events tell the page what happens: "reading" first, the
   * model's plan and next step as it writes, "tool" with nokey_lookup for each lookup,
   * "checking" before each reply's check, and "done" at the end. None carries reply
   * text. When the engine fails, the visitor reads what failed, the cache plan is
   * cleared, and the next request runs on the new engine that restart gave.
   *
   * :param context: The request, from contextOf().
   * :param output: Where the events go, from output().
   * :param signal: The request's abort signal, or undefined.
   * :return: A promise that settles when the answer is complete.
   */
  async answer(context, output, signal) {
    const engine = this.engine();
    const model = `nokey/${MODELS[this.model()]?.label ?? this.model()}`;
    this.serial += 1;
    const id = `nokey-${Date.now()}-${this.serial}`;
    const deadline = new GenerationDeadline({startedAt: context.turnStartedAt, now: this.now, timers: this.timers,
      stop: (active, reason) => {
        try { active.interruptGenerate?.(); } catch { /* The worker may already be gone. */ }
        try { active.worker?.terminate?.(); } catch { /* Still retire an already terminated worker. */ }
        this.abandoned(active, reason);
      }});
    const stop = () => deadline.cancel();
    output.onCancel = stop;
    signal?.addEventListener("abort", stop, {once: true});
    if (signal?.aborted || output.cancelled) stop();
    const stopped = () => deadline.reason !== null || signal?.aborted === true || output.cancelled === true;
    let last = null;
    const progress = (detail) => {
      // The same event twice in a row, as a lookup's, tells the page nothing new.
      const key = JSON.stringify(detail);
      if (key !== last) {
        last = key;
        this.status.progress(detail);
      }
    };
    const started = performance.now();
    this.status.busy(true, started);
    progress({phase: "reading", afterTool: context.afterTool});
    const loop = new AnswerLoop({
      session: this.session,
      engine: engine,
      generate: (...args) => deadline.generate(this.generate, ...args),
      context: context,
      progress: progress,
      record: (step) => this.record(step),
      stopped: stopped,
      restart: this.restart ? () => deadline.wait(this.restart) : null,
      clock: new TurnClock(context.turnStartedAt ?? null, this.now),
    });
    let outcome = null;
    let failure = null;
    try {
      outcome = await loop.run();
    } catch (error) {
      failure = stopped() ? null : error;
    }
    deadline.dispose();
    if (deadline.reason === "timeout" && !signal?.aborted && !output.cancelled) {
      progress({phase: "checking"});
      this.session.transcript = [];
      this.session.cachedTokens = 0;
      this.record({input: [], kind: "error", guard: "turn-timeout", error: "Local generation deadline exceeded"});
      outcome = {kind: "reply", text: GenerationDeadline.timeoutText(context.visitor), raw: null, usage: null, replaced: true};
    }
    this.stats.repeats += loop.used.has("repeated-call") ? 1 : 0;
    this.stats.lastSeconds = Math.round((performance.now() - started) / 100) / 10;
    // The model is done: the page may move again while the reply is typed out. Unless
    // the model was unloaded meanwhile, the status line says how long the answer took.
    this.status.busy(false);
    if (this.engine()) {
      this.status.setState("ready", `${this.readyText()} · last answer ${this.stats.lastSeconds}s`);
    }
    try {
      if (failure !== null) {
        const message = String(failure?.message ?? failure);
        this.session.transcript = [];
        this.failed(message);
        output.write([...EventStream.text(id, model, `The on-device model failed: ${message}`), ...EventStream.end(id, model, "reply", null)]);
      } else if (outcome !== null && (!stopped() || deadline.reason === "timeout") && !signal?.aborted && !output.cancelled) {
        if (outcome.error) {
          this.failed(String(outcome.error?.message ?? outcome.error));
        }
        this.stats.requests += 1;
        this.finish(context, outcome, id);
        await this.send(outcome, output, id, model, () => signal?.aborted === true || output.cancelled === true);
      }
    } finally {
      output.close();
      progress({phase: "done"});
      signal?.removeEventListener("abort", stop);
    }
  }

  /**
   * Keep one generation's step.
   *
   * :param step: The step, from AnswerLoop.entry().
   * :return: The same step, which the loop goes on filling in.
   */
  record(step) {
    this.steps.push(step);
    return step;
  }

  /**
   * Remember an answer before it goes out, so the next request finds it.
   *
   * The model's raw answer is remembered under what the Runtime will send back: the
   * calls' first id, or the reply's text. For a reply NoKey replaced, that text is the
   * one the visitor saw, so the model gets its own answer back, the cache still holds,
   * and MessageConverter notes the reply the visitor saw. For the agent the visitor
   * talks to, the reply becomes the session's lastReply, and correction is the reply
   * when NoKey replaced it, or else null.
   *
   * :param context: The request, from contextOf().
   * :param outcome: The answer, from AnswerLoop.run().
   * :param id: The answer's completion id.
   */
  finish(context, outcome, id) {
    const memory = this.session.memory;
    if (outcome.kind === "calls") {
      AnswerMemory.remember(memory, {kind: "calls", calls: outcome.calls}, id, outcome.raw);
      return;
    }
    if (outcome.raw !== null) {
      AnswerMemory.remember(memory, {kind: "reply", text: outcome.text}, id, outcome.raw);
    }
    if (context.chat) {
      this.session.lastReply = {visitor: context.visitor, reply: outcome.text};
      this.session.correction = outcome.replaced ? outcome.text : null;
    }
  }

  /**
   * Write an answer for the Runtime. Calls go at once. A reply goes in pieces of
   * EventStream.PIECE code points, each waiting EventStream.pauseAfter() before the
   * next, so the chat types it out at about 400 characters a second; on a hidden page,
   * with no pause. The pieces stop when the request stops.
   *
   * :param outcome: The answer, from AnswerLoop.run().
   * :param output: Where the events go.
   * :param id: The answer's completion id.
   * :param model: The model name to report.
   * :param stopped: Tells whether the request stopped.
   * :return: A promise that settles once the answer is written.
   */
  async send(outcome, output, id, model, stopped) {
    if (outcome.records) {
      output.write([...EventStream.text(id, model, outcome.text), ...EventStream.end(id, model, "reply", outcome.usage)]);
      return;
    }
    if (outcome.kind === "calls") {
      output.write([...EventStream.calls(id, model, outcome.calls), ...EventStream.end(id, model, "calls", outcome.usage)]);
      return;
    }
    const pieces = EventStream.pieces(outcome.text, EventStream.PIECE);
    for (let at = 0; at < pieces.length; at += 1) {
      if (stopped()) {
        return;
      }
      output.write([EventStream.chunk(id, model, {content: pieces[at]}, null)]);
      if (at < pieces.length - 1 && !this.hidden()) {
        await this.sleep(EventStream.pauseAfter(pieces[at]));
      }
    }
    if (!stopped()) {
      output.write(EventStream.end(id, model, "reply", outcome.usage));
    }
  }
}
