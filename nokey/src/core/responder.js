// Answers one chat-completions request with the model, as an OpenAI-compatible stream
// of server-sent events.
//
// A request NoKey cannot answer gets a refusal, and one that comes while the model is
// not ready gets a reply that says what to do. Otherwise the model answers: its reply
// text streams as it writes it, and its tool calls go back once they are complete. A
// small model can call the same tool again and again, so a call that repeats one made
// since the visitor's message gets one more generation, for a reply only.
import { MODELS } from "../engine/models.js";
import { AnswerReader } from "../prompt/answer-reader.js";
import { MessageConverter } from "../prompt/messages.js";
import { ToolPrompt } from "../prompt/tool-prompt.js";
import { AnswerMemory } from "../protocol/answer-memory.js";
import { EventStream } from "../protocol/event-stream.js";
import { Status } from "../ui/status.js";
import { generateStream } from "./generator.js";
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
   *   another.
   * :param generate: Runs one generation, as generateStream() does, unless a test gives
   *   another.
   */
  constructor({session, engine, model, notReady, readyText, failed = () => {}, status = Status, generate = generateStream}) {
    this.session = session;
    this.engine = engine;
    this.model = model;
    this.notReady = notReady;
    this.readyText = readyText;
    this.failed = failed;
    this.status = status;
    this.generate = generate;

    /**
     * Counts for measurements: the requests answered, the last answer's seconds, and the
     * repeated calls replaced by a reply.
     */
    this.stats = {
      requests: 0,
      lastSeconds: 0,
      repeats: 0,
    };

    /**
     * Every answered step in this tab, for measurements.
     */
    this.steps = [];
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
   * :return: A promise of {response, done}, as respond() gives.
   */
  chat(init) {
    if (!navigator.gpu) {
      return Promise.resolve(Responder.finished(Responder.refusal("This browser can't run an AI model on its own: it has no WebGPU. Use a recent Chrome or Edge on a computer.")));
    }
    let request = null;
    try {
      request = JSON.parse(init && init.body ? init.body : "{}");
    } catch {
      return Promise.resolve(Responder.finished(Responder.refusal("NoKey could not read this request.")));
    }
    return this.respond(request, init && init.signal);
  }

  /**
   * Start answering one chat-completions request with the local model.
   *
   * :param request: The request's JSON body.
   * :param signal: The request's abort signal, or undefined.
   * :return: A promise of {response, done}: the streamed response, and a promise that
   *   settles when the answer is complete.
   */
  async respond(request, signal) {
    if (!this.engine()) {
      return Responder.finished(Responder.stream({kind: "reply", text: this.notReady()}));
    }
    rememberPrompt(request, this.model());
    const tools = ToolPrompt.usableTools(request.tools);
    const noteFor = (place, text) => this.session.noteFor(place, text);
    const converted = MessageConverter.convert(request.messages, tools, this.session.memory, noteFor, this.session.options.examples);
    const messages = this.session.plan(converted);
    let controller = null;
    const body = new ReadableStream({
      start(c) {
        controller = c;
      },
      cancel: () => {
        this.engine()?.interruptGenerate();
      },
    });
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "X-Nsdeploy-LLM-Route": "nokey-on-device",
      },
    });
    const done = this.answer(request, tools, messages, controller, signal);
    return {response: response, done: done};
  }

  /**
   * Run the model for one request and write its answer to the response's stream: reply
   * text as the model writes it, tool calls once they are complete.
   *
   * :param request: The request's JSON body.
   * :param tools: The function definitions from ToolPrompt.usableTools().
   * :param messages: The messages from Session.plan().
   * :param controller: The response stream's controller.
   * :param signal: The request's abort signal, or undefined.
   * :return: A promise that settles when the answer is complete.
   */
  async answer(request, tools, messages, controller, signal) {
    const engine = this.engine();
    const model = `nokey/${MODELS[this.model()].label}`;
    const id = `nokey-${Date.now()}`;
    const encoder = new TextEncoder();
    let open = true;
    const write = (events) => {
      if (!open) {
        return;
      }
      try {
        for (const event of events) {
          controller.enqueue(encoder.encode(event));
        }
      } catch {
        open = false;
      }
    };
    const close = () => {
      if (open) {
        open = false;
        try {
          controller.close();
        } catch {
          // The reader already went away.
        }
      }
    };
    const stop = () => engine.interruptGenerate();
    signal?.addEventListener("abort", stop, {once: true});
    const started = performance.now();
    this.status.busy(true, started);
    // Tell the page what the model is doing, as it writes: reading, its plan, then the
    // tool it chose or the reply so far.
    const list = request.messages || [];
    const afterTool = list.length > 0 && list[list.length - 1].role === "tool";
    const seen = {plan: "", next: null, text: ""};
    this.status.progress({phase: "reading", afterTool: afterTool});
    const onRaw = (raw) => {
      const now = AnswerReader.progressOf(raw);
      if (now.next !== seen.next && now.next !== null) {
        seen.next = now.next;
        seen.plan = now.plan;
        this.status.progress(now.next === "reply"
          ? {phase: "writing", plan: now.plan, text: seen.text}
          : {phase: "tool", plan: now.plan, tool: now.next});
      } else if (seen.next === null && now.plan !== seen.plan) {
        seen.plan = now.plan;
        this.status.progress({phase: "planning", plan: now.plan});
      }
    };
    let streamed = false;
    const onText = (text) => {
      // The prompt asks for no emoji; this keeps the ones a small model adds anyway out.
      const piece = AnswerReader.withoutEmoji(text);
      if (piece) {
        streamed = true;
        seen.text += piece;
        this.status.progress({phase: "writing", plan: seen.plan, text: seen.text});
        write(EventStream.text(id, model, piece));
      }
    };
    try {
      const cache = this.session.cacheCheck(messages);
      let result = await this.generate(engine, messages, ToolPrompt.answerSchema(tools), onText, onRaw);
      let sent = messages;
      let answer = AnswerReader.read(result.raw, tools);
      // A small model can call the same tool again and again. The result is already in
      // the conversation, so ask once more for a reply only.
      if (answer.kind === "calls" && MessageConverter.repeatsEarlierCall(request.messages, answer.calls)) {
        this.stats.repeats += 1;
        this.session.track(sent, result, cache);
        sent = [...messages, {role: "assistant", content: result.raw}, {
          role: "user",
          content: "That tool already ran with these arguments, and its result is above. Do not call it again. Reply to the visitor now.",
        }];
        seen.next = null;
        this.status.progress({phase: "reading", afterTool: true});
        result = await this.generate(engine, sent, ToolPrompt.answerSchema([]), onText, onRaw);
        answer = AnswerReader.read(result.raw, []);
      }
      if (signal?.aborted) {
        close();
        return;
      }
      this.stats.requests += 1;
      this.stats.lastSeconds = Math.round((performance.now() - started) / 100) / 10;
      AnswerMemory.remember(this.session.memory, answer, id, result.raw);
      this.session.track(sent, result, cache);
      if (answer.kind === "calls") {
        write(EventStream.calls(id, model, answer.calls));
      } else if (!streamed) {
        write(EventStream.text(id, model, AnswerReader.withoutEmoji(answer.text)));
      }
      write(EventStream.end(id, model, answer.kind, result.usage));
      close();
      const extra = result.usage && result.usage.extra ? result.usage.extra : {};
      this.steps.push({
        input: String(messages[messages.length - 1].content).slice(0, 160),
        raw: result.raw,
        cache: cache,
        seconds: this.stats.lastSeconds,
        firstTextSeconds: result.firstTextSeconds,
        promptTokens: result.usage ? result.usage.prompt_tokens : null,
        answerTokens: result.usage ? result.usage.completion_tokens : null,
        extra: extra,
        answer: answer,
      });
    } catch (error) {
      this.session.transcript = [];
      this.failed(error.message);
      write(EventStream.text(id, model, `${streamed ? "\n\n" : ""}The on-device model failed: ${error.message}`));
      write(EventStream.end(id, model, "reply", null));
      close();
    } finally {
      this.status.busy(false);
      // Unless the model was unloaded meanwhile, say how long the answer took.
      if (this.engine()) {
        this.status.setState("ready", `${this.readyText()} · last answer ${this.stats.lastSeconds}s`);
      }
      this.status.progress({phase: "done"});
      signal?.removeEventListener("abort", stop);
    }
  }
}
