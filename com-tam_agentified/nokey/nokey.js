// NoKey: lets an open agentic website run its agents on a model in the visitor's own
// browser, with no API key, no server and no cost.
//
// The site points its default LLM router at a path on itself, such as "./nokey/v1",
// and calls NoKey.install() before the agent runtime boots. NoKey then answers the
// runtime's OpenAI-compatible requests to that path in the page itself: it runs a small
// open model with WebGPU in a Web Worker (WebLLM), and translates tool calls with
// translate.js. Nothing about the conversation leaves the device. The runtime is not
// changed: to it, NoKey is one more OpenAI-compatible router.
//
// The model is downloaded once, only after the visitor agrees, and kept in the
// browser's cache. The visitor can delete it at any time.
import { AnswerMemory, EventStream, ReplyStream, ToolPrompt } from "./translate.js";

/**
 * Answers model requests for a path on the site with a model running in the browser.
 */
export class NoKey {
  /**
   * The models NoKey offers, best first. Both are under 1 GB and speak 119 languages.
   * sizeMB is the download, measured from the model files; vramMB what the GPU needs.
   */
  static MODELS = {
    "Qwen3-1.7B-q4f16_1-MLC": {
      label: "Qwen3 1.7B",
      sizeMB: 968,
      vramMB: 2040,
      minMemoryGB: 8,
      note: "Better answers",
    },
    "Qwen3-0.6B-q4f16_1-MLC": {
      label: "Qwen3 0.6B",
      sizeMB: 335,
      vramMB: 1403,
      minMemoryGB: 4,
      note: "Lighter, more mistakes",
    },
  };

  /**
   * Below these speeds, in tokens per second, NoKey suggests a lighter model: reading a
   * site's instructions would take over half a minute, or replies would crawl.
   */
  static SLOW_PREFILL = 60;
  static SLOW_DECODE = 6;

  /**
   * The model used when the visitor has not chosen one.
   */
  static DEFAULT_MODEL = "Qwen3-1.7B-q4f16_1-MLC";

  /**
   * Where the visitor's choice of model is kept in this browser.
   */
  static STORAGE_KEY = "nokey-model";

  /**
   * The router path, the same one the manifest's llm_router.base_url names.
   */
  static PATH = "/nokey/v1";

  /**
   * Context window for the model, in tokens. Both models' cache for 8,192 tokens fits
   * next to their weights on a 4 GB laptop GPU.
   */
  static CONTEXT = 8192;

  /**
   * The longest answer, in tokens.
   */
  static MAX_ANSWER_TOKENS = 600;

  /**
   * Tokens kept free for the next answer when NoKey decides whether a conversation
   * still fits in the context window.
   */
  static ANSWER_ROOM = 800;

  /**
   * The opening exchange of every conversation. The model reads the site's long
   * instructions while the page loads, ending with this exchange; every first message
   * then starts from that cache instead of reading them again.
   */
  static PRIME_USER = "(The visitor has opened the chat. Reply with the single word: Ready.)";

  static nativeFetch = null;
  static engine = null;
  static loading = null;
  static model = NoKey.DEFAULT_MODEL;
  static explicitChoice = false;
  static options = {};

  /**
   * Where the model is: idle, unsupported, offer, declined, loading, warming, ready,
   * thinking or error, with the download's progress and the last error.
   */
  static state = "idle";
  static percent = 0;
  static error = "";

  /**
   * Requests wait here, so the engine answers one at a time.
   */
  static queue = Promise.resolve();

  /**
   * The status elements, and the panel's seconds counter while the model works.
   */
  static ui = null;
  static ticker = null;

  static stats = {
    requests: 0,
    lastSeconds: 0,
    repeats: 0,
  };

  /**
   * The model's raw answers, sent back unchanged so the engine reuses its cache.
   */
  static memory = new Map();

  /**
   * The note from the page each visitor message carried, by its place and text, so a
   * later request repeats it exactly and the cache still matches.
   */
  static notes = new Map();

  /**
   * Give the page's note for a visitor message: the one it carried before, or, for a
   * new message, a fresh one from the site's contextNote option, which gets the message
   * and its language.
   *
   * :param place: The message's place among the visitor's messages, from 1.
   * :param text: The message.
   * :return: The note, or "".
   */
  static noteFor(place, text) {
    const key = `${place}\u0000${text}`;
    if (NoKey.notes.has(key)) {
      return NoKey.notes.get(key);
    }
    let note = "";
    try {
      const make = NoKey.options.contextNote;
      note = make ? String(make(text, ToolPrompt.detectLanguage(text)) || "") : "";
    } catch {
      note = "";
    }
    NoKey.notes.set(key, note);
    return note;
  }

  /**
   * Every answered step in this tab, for measurements.
   */
  static steps = [];

  /**
   * Every message the model's cache holds, ending with its last answer, and about how
   * many tokens that is.
   */
  static previous = [];
  static cachedTokens = 0;

  /**
   * The primed opening: the system prompt it was made for and the model's answer. The
   * site's instructions to prime with come from this browser's last visit, or from the
   * prime file the site publishes.
   */
  static prime = null;
  static primeSource = null;

  /**
   * What NoKey learned about this device, and the model's measured speed.
   */
  static device = null;
  static speed = null;
  static primeFile = Promise.resolve(null);
  static warmSeconds = null;

  // ----- Setup -----------------------------------------------------------------------

  /**
   * Start answering requests for the router path. Call it before the runtime boots.
   *
   * :param options: mount, an element or selector to show NoKey's status and download
   *   offer in (a floating panel when left out); prime, the URL of the site's prime file;
   *   readAhead, an async function that returns facts that do not change during a
   *   visit, as {tool, note, result}, for the model to read before the first message;
   *   contextNote, a function (message, language) that returns a short note to add to
   *   each new visitor message, such as the current order and the facts that answer
   *   it; model, to choose a model from MODELS.
   */
  static install(options = {}) {
    if (typeof window === "undefined" || NoKey.nativeFetch) {
      return;
    }
    NoKey.options = options;
    let saved = null;
    try {
      saved = localStorage.getItem(NoKey.STORAGE_KEY);
    } catch {
      // Storage can be off; the default model is used then.
    }
    const asked = new URLSearchParams(location.search).get("nokey-model");
    for (const choice of [asked, saved, options.model]) {
      if (choice && Object.hasOwn(NoKey.MODELS, choice)) {
        NoKey.model = choice;
        NoKey.explicitChoice = choice === asked || choice === saved;
        break;
      }
    }
    NoKey.nativeFetch = window.fetch.bind(window);
    window.fetch = NoKey.fetch;
    // Reachable from the browser console, to see each step's timing.
    window.NoKey = NoKey;
    NoKey.mountUi(options.mount);
    if (options.prime) {
      NoKey.primeFile = NoKey.nativeFetch(options.prime).then((response) => (response.ok ? response.json() : null)).then((source) => {
        if (source && typeof source.system === "string" && Array.isArray(source.tools)) {
          NoKey.primeSource = source;
          return source;
        }
        return null;
      }).catch(() => null);
    }
    // Wait until the page has loaded, so this never slows the page down.
    const prepare = () => setTimeout(NoKey.prepare, 300);
    if (document.readyState === "complete") {
      prepare();
    } else {
      window.addEventListener("load", prepare, {once: true});
    }
  }

  /**
   * Start a model that is already in this browser, or offer to download one.
   */
  static async prepare() {
    NoKey.device = await NoKey.inspectDevice();
    if (!NoKey.device.supported) {
      NoKey.setState("unsupported", NoKey.unsupportedText(NoKey.device.reason));
      return;
    }
    if (!NoKey.explicitChoice || !Object.hasOwn(NoKey.MODELS, NoKey.model)) {
      NoKey.model = NoKey.device.recommended;
    }
    try {
      const webllm = await import("./vendor/web-llm.js");
      const candidates = NoKey.explicitChoice ? [NoKey.model] : [NoKey.model, ...NoKey.device.models];
      for (const id of candidates) {
        if (await webllm.hasModelInCache(NoKey.engineId(id), NoKey.appConfig(webllm)).catch(() => false)) {
          NoKey.model = id;
          NoKey.ready().catch(() => {});
          return;
        }
      }
      NoKey.offer();
    } catch (error) {
      NoKey.error = error.message;
      NoKey.setState("error", `On-device AI could not start: ${error.message}`);
    }
  }

  /**
   * Look at the device before offering a download. Browsers tell only roughly what a
   * device has, so this leans to the lighter model, and NoKey measures the real speed
   * once a model runs.
   *
   * :return: A promise of {supported, reason, models, recommended, f16, gpu, memoryGB}:
   *   whether a model can run here, why not, the models that fit, the one to suggest,
   *   whether the GPU has 16-bit floats, the GPU's name and the device's memory.
   */
  static async inspectDevice() {
    const result = {
      supported: false,
      reason: "",
      models: [],
      recommended: null,
      f16: true,
      gpu: "",
      memoryGB: typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : null,
    };
    const mobile = navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    if (mobile) {
      result.reason = "phone";
      return result;
    }
    if (!navigator.gpu) {
      result.reason = "no-webgpu";
      return result;
    }
    let adapter = null;
    try {
      adapter = await navigator.gpu.requestAdapter({powerPreference: "high-performance"});
    } catch {
      adapter = null;
    }
    const info = adapter ? adapter.info || {} : {};
    if (!adapter || info.isFallbackAdapter || adapter.isFallbackAdapter) {
      result.reason = "no-gpu";
      return result;
    }
    result.gpu = [info.vendor, info.architecture].filter(Boolean).join(" ");
    result.f16 = adapter.features.has("shader-f16");
    if (result.memoryGB !== null && result.memoryGB < 4) {
      result.reason = "low-memory";
      return result;
    }
    const fits = (id) => result.memoryGB === null || result.memoryGB >= NoKey.MODELS[id].minMemoryGB;
    result.models = Object.keys(NoKey.MODELS).filter(fits);
    if (!result.models.length) {
      result.reason = "low-memory";
      return result;
    }
    result.supported = true;
    const lightest = result.models[result.models.length - 1];
    const strong = NoKey.STRONG_GPUS.test(String(info.vendor || ""));
    result.recommended = strong && result.models.includes(NoKey.DEFAULT_MODEL) ? NoKey.DEFAULT_MODEL : lightest;
    return result;
  }

  /**
   * GPU makers whose GPUs run the recommended model well: discrete NVIDIA and AMD GPUs,
   * and Apple's chips. Others, such as Intel's integrated GPUs, get the lighter model
   * first.
   */
  static STRONG_GPUS = /^(nvidia|amd|apple)$/i;

  /**
   * What the status line says when this device can't run a model.
   *
   * :param reason: The reason from inspectDevice().
   * :return: The text.
   */
  static unsupportedText(reason) {
    const texts = {
      "phone": "On-device AI runs on computers, not phones. The page still works.",
      "no-webgpu": "This browser can't run AI on your device. Use a recent Chrome, Edge, Safari or Firefox on a computer. The page still works.",
      "no-gpu": "This computer's graphics can't run AI on the device. The page still works.",
      "low-memory": "This computer has too little memory to run AI on the device. The page still works.",
    };
    return texts[reason] || "On-device AI can't run here. The page still works.";
  }

  /**
   * The id WebLLM loads for a model: its 32-bit build on a GPU without 16-bit floats.
   *
   * :param id: The model's id in MODELS.
   * :return: The id to load.
   */
  static engineId(id) {
    return NoKey.device && !NoKey.device.f16 ? id.replace("q4f16_1", "q4f32_1") : id;
  }

  /**
   * Tell whether the browser offers Cross-Origin Storage, which lets every site that uses
   * NoKey share one copy of a model. It is an early proposal: today it takes a browser
   * extension, and NoKey uses it whenever it is there.
   *
   * :return: True when the browser has it.
   */
  static sharedStorage() {
    return typeof navigator !== "undefined" && typeof navigator.crossOriginStorage?.getFileHandle === "function";
  }

  /**
   * WebLLM's settings: models in Cross-Origin Storage when the browser has it, else in
   * this site's own cache.
   *
   * :param webllm: The WebLLM module.
   * :return: The app config, or undefined for WebLLM's default.
   */
  static appConfig(webllm) {
    return NoKey.sharedStorage() ? {...webllm.prebuiltAppConfig, cacheBackend: "cross-origin"} : undefined;
  }

  /**
   * Tell whether the model can answer now.
   *
   * :return: True when the model is loaded and not still reading the site's instructions.
   */
  static isReady() {
    return NoKey.state === "ready" || NoKey.state === "thinking";
  }

  /**
   * Show the offer to download a model, and load it when the visitor chooses one.
   */
  static async offer() {
    NoKey.setState("offer", "Choose a model to chat with no key.");
    const chosen = await NoKey.askToDownload();
    if (chosen) {
      NoKey.choose(chosen);
      NoKey.ready().catch(() => {});
    } else {
      NoKey.setState("declined", "On-device AI is off. You can still order with the page's buttons.");
      NoKey.ui.turnOn.hidden = false;
    }
  }

  /**
   * Keep the visitor's choice of model.
   *
   * :param id: The model's id.
   */
  static choose(id) {
    NoKey.model = id;
    NoKey.explicitChoice = true;
    try {
      localStorage.setItem(NoKey.STORAGE_KEY, id);
    } catch {
      // The choice then lasts for this visit only.
    }
  }

  /**
   * What the assistant says while the model is not ready, in place of an answer, so the
   * visitor knows what to do and the message does not wait out its time limit.
   *
   * :return: The text.
   */
  static notReadyText() {
    const label = NoKey.MODELS[NoKey.model].label;
    if (NoKey.state === "loading" || NoKey.state === "warming") {
      return `⏳ The on-device AI (${label}) is still getting ready: ${NoKey.percent}%. Please send your message again in a moment. · AI đang chuẩn bị trên máy bạn, bạn gửi lại sau giây lát nhé.`;
    }
    if (NoKey.state === "error") {
      return `The on-device AI could not start: ${NoKey.error}. You can still order with the page's buttons.`;
    }
    return "This assistant runs on your own device, with no key and no account. Choose a model above the chat (it downloads once), then send your message again. · Trợ lý chạy ngay trên máy bạn: chọn model phía trên khung chat rồi gửi lại tin nhắn.";
  }

  // ----- The router ------------------------------------------------------------------

  /**
   * Find which NoKey endpoint a request is for.
   *
   * :param input: fetch()'s first argument.
   * :return: "chat", "models", or null for a request NoKey leaves alone.
   */
  static endpoint(input) {
    let url = null;
    try {
      url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
    } catch {
      return null;
    }
    if (url.origin !== location.origin) {
      return null;
    }
    if (url.pathname.endsWith(`${NoKey.PATH}/chat/completions`)) {
      return "chat";
    }
    if (url.pathname.endsWith(`${NoKey.PATH}/models`)) {
      return "models";
    }
    return null;
  }

  /**
   * Stand in for window.fetch: answer NoKey's endpoints here, and pass everything else on.
   *
   * :param input: fetch()'s first argument.
   * :param init: fetch()'s second argument.
   * :return: A promise of the response.
   */
  static fetch(input, init) {
    const endpoint = NoKey.endpoint(input);
    if (endpoint === null) {
      return NoKey.nativeFetch(input, init);
    }
    if (endpoint === "models") {
      return Promise.resolve(new Response(JSON.stringify({object: "list", data: []}), {
        status: 200,
        headers: {"Content-Type": "application/json"},
      }));
    }
    // The response comes back as soon as the model starts writing, but the next request
    // waits until this one's answer is complete.
    const job = NoKey.queue.then(() => NoKey.chat(init));
    NoKey.queue = job.then((started) => started.done).catch(() => {});
    return job.then((started) => started.response);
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
   * An exact answer the site can give for this request, when it installed a settle
   * function. Used for questions the menu itself can answer, so the model is not asked.
   *
   * :param request: The chat-completions body.
   * :return: {kind: "reply", text} or {kind: "calls", calls}, or null.
   */
  static knownAnswer(request) {
    const settle = NoKey.options && NoKey.options.settle;
    if (typeof settle !== "function") {
      return null;
    }
    try {
      const answer = settle(request);
      if (!answer) {
        return null;
      }
      if (answer.kind === "reply" && typeof answer.text === "string" && answer.text.trim()) {
        return answer;
      }
      if (answer.kind === "calls" && Array.isArray(answer.calls) && answer.calls.length) {
        return answer;
      }
    } catch {
      // A broken settle must not stop the model from answering.
    }
    return null;
  }

  /**
   * Start answering one chat-completions request with the local model.
   *
   * :param init: The request's init, with its JSON body and signal.
   * :return: A promise of {response, done}: the streamed response, and a promise that
   *   settles when the answer is complete.
   */
  static async chat(init) {
    const now = (response) => ({response: response, done: Promise.resolve()});
    if (!navigator.gpu) {
      return now(NoKey.refusal("This browser can't run an AI model on its own: it has no WebGPU. Use a recent Chrome or Edge on a computer."));
    }
    let request = null;
    try {
      request = JSON.parse(init && init.body ? init.body : "{}");
    } catch {
      return now(NoKey.refusal("NoKey could not read this request."));
    }
    // Questions the menu can settle are answered here, so a small model cannot repeat
    // an earlier list in their place. This also works while the model is still loading.
    const known = NoKey.knownAnswer(request);
    if (known) {
      const model = NoKey.engine ? `nokey/${NoKey.MODELS[NoKey.model].label}` : "nokey/menu";
      return now(NoKey.stream(known, model));
    }
    if (!NoKey.engine) {
      if (NoKey.state === "declined") {
        NoKey.offer();
      }
      return now(NoKey.stream({kind: "reply", text: NoKey.notReadyText()}));
    }
    NoKey.rememberPrompt(request);
    const tools = ToolPrompt.usableTools(request.tools);
    const converted = ToolPrompt.messages(request.messages, tools, NoKey.memory, NoKey.noteFor, NoKey.options.examples);
    const messages = NoKey.plan(converted);
    let controller = null;
    const body = new ReadableStream({
      start(c) {
        controller = c;
      },
      cancel() {
        NoKey.engine?.interruptGenerate();
      },
    });
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "X-Nsdeploy-LLM-Route": "nokey-on-device",
      },
    });
    const done = NoKey.answer(request, tools, messages, controller, init && init.signal);
    return {response: response, done: done};
  }

  /**
   * Run the model for one request and write its answer to the response's stream: reply
   * text as the model writes it, tool calls once they are complete.
   *
   * :param request: The request's JSON body.
   * :param tools: The function definitions from usableTools().
   * :param messages: The messages from plan().
   * :param controller: The response stream's controller.
   * :param signal: The request's abort signal, or undefined.
   * :return: A promise that settles when the answer is complete.
   */
  static async answer(request, tools, messages, controller, signal) {
    const engine = NoKey.engine;
    const model = `nokey/${NoKey.MODELS[NoKey.model].label}`;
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
    NoKey.busy(true, started);
    // Tell the page what the model is doing, as it writes: reading, its plan, then the
    // tool it chose or the reply so far.
    const list = request.messages || [];
    const afterTool = list.length > 0 && list[list.length - 1].role === "tool";
    const seen = {plan: "", next: null, text: ""};
    NoKey.progress({phase: "reading", afterTool: afterTool});
    const onRaw = (raw) => {
      const now = ToolPrompt.progressOf(raw);
      if (now.next !== seen.next && now.next !== null) {
        seen.next = now.next;
        seen.plan = now.plan;
        NoKey.progress(now.next === "reply"
          ? {phase: "writing", plan: now.plan, text: seen.text}
          : {phase: "tool", plan: now.plan, tool: now.next});
      } else if (seen.next === null && now.plan !== seen.plan) {
        seen.plan = now.plan;
        NoKey.progress({phase: "planning", plan: now.plan});
      }
    };
    let streamed = false;
    const onText = (text) => {
      // The prompt asks for no emoji; this keeps the ones a small model adds anyway out.
      const piece = ToolPrompt.withoutEmoji(text);
      if (piece) {
        streamed = true;
        seen.text += piece;
        NoKey.progress({phase: "writing", plan: seen.plan, text: seen.text});
        write(EventStream.text(id, model, piece));
      }
    };
    try {
      const cache = NoKey.cacheCheck(messages);
      let result = await NoKey.generateStream(engine, messages, ToolPrompt.answerSchema(tools), onText, onRaw);
      let sent = messages;
      let answer = ToolPrompt.readAnswer(result.raw, tools);
      // A small model can call the same tool again and again. The result is already in
      // the conversation, so ask once more for a reply only.
      if (answer.kind === "calls" && ToolPrompt.repeatsEarlierCall(request.messages, answer.calls)) {
        NoKey.stats.repeats += 1;
        NoKey.track(sent, result, cache);
        sent = [...messages, {role: "assistant", content: result.raw}, {
          role: "user",
          content: "That tool already ran with these arguments, and its result is above. Do not call it again. Reply to the visitor now.",
        }];
        seen.next = null;
        NoKey.progress({phase: "reading", afterTool: true});
        result = await NoKey.generateStream(engine, sent, ToolPrompt.answerSchema([]), onText, onRaw);
        answer = ToolPrompt.readAnswer(result.raw, []);
      }
      if (signal?.aborted) {
        close();
        return;
      }
      NoKey.stats.requests += 1;
      NoKey.stats.lastSeconds = Math.round((performance.now() - started) / 100) / 10;
      AnswerMemory.remember(NoKey.memory, answer, id, result.raw);
      NoKey.track(sent, result, cache);
      if (answer.kind === "calls") {
        write(EventStream.calls(id, model, answer.calls));
      } else if (!streamed) {
        write(EventStream.text(id, model, ToolPrompt.withoutEmoji(answer.text)));
      }
      write(EventStream.end(id, model, answer.kind, result.usage));
      close();
      const extra = result.usage && result.usage.extra ? result.usage.extra : {};
      NoKey.steps.push({
        input: String(messages[messages.length - 1].content).slice(0, 160),
        raw: result.raw,
        cache: cache,
        seconds: NoKey.stats.lastSeconds,
        firstTextSeconds: result.firstTextSeconds,
        promptTokens: result.usage ? result.usage.prompt_tokens : null,
        answerTokens: result.usage ? result.usage.completion_tokens : null,
        extra: extra,
        answer: answer,
      });
    } catch (error) {
      NoKey.previous = [];
      NoKey.error = error.message;
      write(EventStream.text(id, model, `${streamed ? "\n\n" : ""}The on-device model failed: ${error.message}`));
      write(EventStream.end(id, model, "reply", null));
      close();
    } finally {
      NoKey.busy(false);
      NoKey.progress({phase: "done"});
      signal?.removeEventListener("abort", stop);
    }
  }

  /**
   * Tell the page what the model is doing now, with a "nokey:progress" window event.
   *
   * :param detail: phase, one of "reading" (with afterTool, true when it reads a tool's
   *   result), "planning", "tool" (with tool, the tool's name), "writing" (with text, the
   *   reply so far) or "done"; and plan, the model's plan as far as it is written.
   */
  static progress(detail) {
    try {
      window.dispatchEvent(new CustomEvent("nokey:progress", {detail: detail}));
    } catch {
      // A listener's error must not stop the answer.
    }
  }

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
  static async generateStream(engine, messages, schema, onText, onRaw) {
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
      max_tokens: NoKey.MAX_ANSWER_TOKENS,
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

  /**
   * Make a response with a complete answer, for answers that need no model.
   *
   * :param answer: {kind: "reply", text}.
   * :return: The response.
   */
  static stream(answer, model = "nokey/not-ready") {
    const events = EventStream.encode(answer, model, `nokey-${Date.now()}`, null);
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

  // ----- Reusing the model's cache ---------------------------------------------------

  /**
   * Update what the cache holds after a step.
   *
   * :param sent: The messages the step sent.
   * :param result: The step's result from generateStream().
   * :param cache: The step's cacheCheck() result.
   */
  static track(sent, result, cache) {
    const tokens = result.usage ? result.usage.prompt_tokens + result.usage.completion_tokens : 0;
    NoKey.cachedTokens = cache === "reused" ? NoKey.cachedTokens + tokens : tokens;
    NoKey.previous = [...sent, {role: "assistant", content: result.raw}];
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
   * :param converted: The messages from ToolPrompt.messages().
   * :return: The messages to send.
   */
  static plan(converted) {
    const system = converted[0];
    let planned = converted;
    if (NoKey.prime && NoKey.prime.system === system.content) {
      planned = [
        system,
        {role: "user", content: NoKey.prime.user},
        {role: "assistant", content: NoKey.prime.raw},
        ...converted.slice(1),
      ];
    }
    const history = planned.slice(0, -1);
    const newest = planned[planned.length - 1];
    const before = NoKey.previous;
    if (!before.length || ToolPrompt.isPrefix(history, before)) {
      return planned;
    }
    const fits = NoKey.cachedTokens + NoKey.estimateTokens(newest.content) + NoKey.ANSWER_ROOM <= NoKey.CONTEXT;
    if (fits && ToolPrompt.isCondensedFrom(history, before)) {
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
  static cacheCheck(messages) {
    const before = NoKey.previous;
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
   * The key the site's instructions are kept under in this browser.
   *
   * :return: The key.
   */
  static promptKey() {
    return `nokey-prompt:${location.pathname}:${NoKey.model}`;
  }

  /**
   * Keep the site's instructions and tools from a first message, so the next visit can
   * read them while the page loads.
   *
   * :param request: The request's JSON body.
   */
  static rememberPrompt(request) {
    const messages = request.messages || [];
    if (messages.length !== 2 || messages[0].role !== "system") {
      return;
    }
    try {
      localStorage.setItem(NoKey.promptKey(), JSON.stringify({system: messages[0].content, tools: request.tools || []}));
    } catch {
      // Without storage, the site's prime file is used.
    }
  }

  /**
   * Read the site's instructions in the background and end with the primed opening
   * exchange. The answer schema is the real one, so its grammar is ready too.
   */
  static async warm() {
    // The site's prime file matches the site as published, so it comes first; this
    // browser's copy from an earlier visit is for sites without one.
    let source = NoKey.primeSource || await NoKey.primeFile;
    if (!source) {
      try {
        const saved = JSON.parse(localStorage.getItem(NoKey.promptKey()) || "null");
        if (saved && typeof saved.system === "string" && Array.isArray(saved.tools)) {
          source = saved;
        }
      } catch {
        // No copy either.
      }
    }
    if (!source || !NoKey.engine) {
      return;
    }
    const job = NoKey.queue.then(async () => {
      const tools = ToolPrompt.usableTools(source.tools);
      const system = ToolPrompt.messages([{role: "system", content: source.system}], tools, undefined, undefined, NoKey.options.examples)[0];
      let user = NoKey.PRIME_USER;
      try {
        const ahead = NoKey.options.readAhead ? await NoKey.options.readAhead() : null;
        if (ahead && ahead.tool && ahead.result) {
          user = `${user}\n\nResult of ${ahead.tool}, read ahead when the page loaded (${ahead.note}):\n${ToolPrompt.compactResult(JSON.stringify(ahead.result))}`;
        }
      } catch {
        // Without facts read ahead, the model calls the tool when it needs them.
      }
      const messages = [system, {role: "user", content: user}];
      const started = performance.now();
      NoKey.setState("warming", "Reading this restaurant's menu and rules, so answers come faster…", 100);
      document.documentElement.classList.add("nokey-busy");
      try {
        // The real answer grammar first, so it is compiled before the visitor's first
        // message. If the model calls a tool here, a fixed answer takes its place.
        let result = await NoKey.generateStream(NoKey.engine, messages, ToolPrompt.answerSchema(tools), () => {});
        if (result.finishReason !== "stop" || ToolPrompt.readAnswer(result.raw, tools).kind !== "reply") {
          result = await NoKey.generateStream(NoKey.engine, messages, {
            type: "object",
            properties: {
              reply: {enum: ["Ready."]},
            },
            required: ["reply"],
            additionalProperties: false,
          }, () => {});
        }
        if (result.finishReason === "stop") {
          NoKey.prime = {system: system.content, user: user, raw: result.raw};
          NoKey.track(messages, result, "new");
          NoKey.warmSeconds = Math.round((performance.now() - started) / 100) / 10;
          NoKey.measure(result.usage);
        }
      } catch {
        // Without a prime, the first message reads the instructions itself.
      } finally {
        document.documentElement.classList.remove("nokey-busy");
      }
      NoKey.setState("ready", NoKey.readyText());
    });
    NoKey.queue = job.catch(() => {});
  }

  // ----- Loading the model -----------------------------------------------------------

  /**
   * Load the model once.
   *
   * :return: A promise of the engine.
   */
  static ready() {
    if (NoKey.engine) {
      return Promise.resolve(NoKey.engine);
    }
    if (!NoKey.loading) {
      NoKey.loading = NoKey.load().catch((error) => {
        NoKey.loading = null;
        throw error;
      });
    }
    return NoKey.loading;
  }

  /**
   * The status line once the model is ready.
   *
   * :return: The text.
   */
  static readyText() {
    return `AI on your device · ${NoKey.MODELS[NoKey.model].label} · no key, nothing sent`;
  }

  /**
   * Download the model if needed, and start the engine in a worker. Only call it once
   * the model is cached or the visitor has chosen it.
   *
   * :return: A promise of the engine.
   */
  static async load() {
    NoKey.percent = 0;
    NoKey.ui.turnOn.hidden = true;
    NoKey.ui.offer.hidden = true;
    const webllm = await import("./vendor/web-llm.js");
    const info = NoKey.MODELS[NoKey.model];
    const engineId = NoKey.engineId(NoKey.model);
    const appConfig = NoKey.appConfig(webllm);
    const cached = await webllm.hasModelInCache(engineId, appConfig).catch(() => false);
    const verb = cached ? "Starting" : "Downloading";
    NoKey.setState("loading", `${verb} ${info.label}…`, 0);
    try {
      const progress = {
        appConfig: appConfig,
        initProgressCallback: (report) => {
          // WebLLM reports downloading and then compiling; never let the bar go back.
          NoKey.percent = Math.max(NoKey.percent, Math.round((report.progress || 0) * 100));
          NoKey.setState("loading", `${verb} ${info.label} · ${NoKey.percent}%`, NoKey.percent);
        },
      };
      const params = new URLSearchParams(location.search);
      const asked = Number(params.get("nokey-context"));
      const chatOptions = {
        context_window_size: Number.isInteger(asked) && asked >= 2048 ? asked : NoKey.CONTEXT,
      };
      // Cross-Origin Storage is the page's, not the worker's, so the engine then runs on
      // the page. ?nokey-worker=0 does the same, to compare speeds.
      const onPage = params.get("nokey-worker") === "0" || !!appConfig;
      const engine = onPage
        ? await webllm.CreateMLCEngine(engineId, progress, chatOptions)
        : await webllm.CreateWebWorkerMLCEngine(new Worker(new URL("./worker.js", import.meta.url), {type: "module"}), engineId, progress, chatOptions);
      if (params.get("nokey-debug") === "1") {
        engine.setLogLevel("INFO");
      }
      NoKey.engine = engine;
      NoKey.setState("ready", NoKey.readyText());
      NoKey.warm();
      return engine;
    } catch (error) {
      NoKey.error = error.message;
      NoKey.setState("error", `On-device AI could not start: ${error.message}`);
      throw error;
    }
  }

  /**
   * Keep the model's measured speed, and suggest a lighter model when it is slow.
   *
   * :param usage: The usage of a step that read many tokens.
   */
  static measure(usage) {
    const extra = usage && usage.extra ? usage.extra : null;
    if (!extra) {
      return;
    }
    NoKey.speed = {
      prefill: Math.round(extra.prefill_tokens_per_s || 0),
      decode: Math.round(extra.decode_tokens_per_s || 0),
    };
    const lighter = NoKey.device ? NoKey.device.models.slice(NoKey.device.models.indexOf(NoKey.model) + 1)[0] : null;
    const slow = NoKey.speed.prefill < NoKey.SLOW_PREFILL || NoKey.speed.decode < NoKey.SLOW_DECODE;
    NoKey.showAdvice(slow && lighter ? lighter : null);
    NoKey.renderSettings();
  }

  /**
   * Show or hide the suggestion to switch to a lighter model.
   *
   * :param id: The lighter model's id, or null to hide it.
   */
  static showAdvice(id) {
    const advice = NoKey.ui && NoKey.ui.advice;
    if (!advice) {
      return;
    }
    advice.hidden = !id;
    NoKey.ui.root.classList.toggle("nokey-has-advice", !!id);
    if (!id) {
      return;
    }
    const info = NoKey.MODELS[id];
    advice.querySelector("span").textContent =
      `${NoKey.MODELS[NoKey.model].label} runs slowly on this device. ${info.label} is faster (${(info.sizeMB / 1000).toFixed(2)} GB, once).`;
    const button = advice.querySelector("button");
    button.textContent = `Switch to ${info.label}`;
    button.onclick = () => {
      NoKey.showAdvice(null);
      NoKey.switchModel(id);
    };
  }

  /**
   * Stop the model and forget its cache, before switching or deleting it.
   */
  static async unload() {
    const engine = NoKey.engine;
    NoKey.engine = null;
    NoKey.loading = null;
    NoKey.prime = null;
    NoKey.previous = [];
    NoKey.cachedTokens = 0;
    NoKey.memory.clear();
    NoKey.notes.clear();
    if (engine) {
      await engine.unload().catch(() => {});
    }
  }

  /**
   * Switch to another model, downloading it if needed. The visitor chose it, so this is
   * their consent.
   *
   * :param id: The model's id.
   */
  static async switchModel(id) {
    if (!Object.hasOwn(NoKey.MODELS, id) || (id === NoKey.model && NoKey.engine)) {
      return;
    }
    await NoKey.unload();
    NoKey.choose(id);
    NoKey.renderSettings();
    NoKey.ready().catch(() => {});
  }

  /**
   * Delete the model from this browser, and offer the download again.
   */
  static async deleteModel() {
    const id = NoKey.model;
    await NoKey.unload();
    const webllm = await import("./vendor/web-llm.js");
    await webllm.deleteModelAllInfoInCache(NoKey.engineId(id), NoKey.appConfig(webllm)).catch(() => {});
    try {
      localStorage.removeItem(NoKey.STORAGE_KEY);
      localStorage.removeItem(NoKey.promptKey());
    } catch {
      // Nothing was stored.
    }
    NoKey.explicitChoice = false;
    NoKey.renderSettings();
    NoKey.offer();
  }

  // ----- The status UI ---------------------------------------------------------------

  /**
   * Mark the page busy while the model works, and count the seconds.
   *
   * The page's CSS animations share the GPU with the model, and on a laptop GPU they
   * halved its speed in our measurements, so they pause while the model works. An
   * element with the class "nokey-live", and everything in it, keeps moving: use it for
   * a small "thinking" indicator. One small spinner cost about 8% of the speed.
   *
   * :param on: True when the model starts, false when it ends.
   * :param started: performance.now() at the start, when on is true.
   */
  static busy(on, started) {
    document.documentElement.classList.toggle("nokey-busy", on);
    clearInterval(NoKey.ticker);
    if (on) {
      const tick = () => NoKey.setState("thinking", `Thinking on your device… ${Math.round((performance.now() - started) / 1000)}s`);
      tick();
      NoKey.ticker = setInterval(tick, 1000);
    } else if (NoKey.engine) {
      NoKey.setState("ready", `${NoKey.readyText()} · last answer ${NoKey.stats.lastSeconds}s`);
    }
  }

  /**
   * Show a state in the status line and tell the page.
   *
   * :param state: The state.
   * :param text: The status line.
   * :param percent: The progress bar, or undefined to hide it.
   */
  static setState(state, text, percent) {
    NoKey.state = state;
    if (NoKey.ui) {
      NoKey.ui.root.dataset.state = state;
      NoKey.ui.line.textContent = text;
      NoKey.ui.bar.parentElement.hidden = percent === undefined || state !== "loading";
      NoKey.ui.bar.style.width = `${percent || 0}%`;
    }
    window.dispatchEvent(new CustomEvent("nokey:state", {
      detail: {
        state: state,
        text: text,
        percent: percent,
        model: NoKey.model,
      },
    }));
  }

  /**
   * Ask the visitor before the first download, with a choice of model.
   *
   * :return: A promise of the chosen model's id, or null when the visitor declines.
   */
  static askToDownload() {
    return new Promise((resolve) => {
      const offer = NoKey.ui.offer;
      const choices = offer.querySelector(".nokey-choices");
      choices.replaceChildren();
      const answer = (value) => {
        offer.hidden = true;
        resolve(value);
      };
      const ids = NoKey.device ? NoKey.device.models : Object.keys(NoKey.MODELS);
      for (const id of ids) {
        const info = NoKey.MODELS[id];
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nokey-choice";
        if (id === NoKey.model) {
          button.dataset.recommended = "true";
        }
        const name = document.createElement("strong");
        name.textContent = info.label;
        const meta = document.createElement("span");
        meta.textContent = `${(info.sizeMB / 1000).toFixed(2)} GB, once · ${id === NoKey.model ? "Suggested for this device" : info.note}`;
        button.append(name, meta);
        button.addEventListener("click", () => answer(id));
        choices.append(button);
      }
      offer.querySelector(".nokey-later").onclick = () => answer(null);
      offer.hidden = false;
    });
  }

  /**
   * Add NoKey's status line and download offer to the page.
   *
   * :param mount: An element or selector to put them in, or undefined for a floating panel.
   */
  static mountUi(mount) {
    const target = typeof mount === "string" ? document.querySelector(mount) : mount;
    const root = document.createElement(target ? "div" : "aside");
    root.className = target ? "nokey" : "nokey nokey-floating";
    root.dataset.state = "idle";
    root.innerHTML = `
      <div class="nokey-status">
        <span class="nokey-dot" aria-hidden="true"></span>
        <span class="nokey-line" role="status" aria-live="polite"></span>
      </div>
      <div class="nokey-bar" hidden><span></span></div>
      <div class="nokey-offer" hidden>
        <p class="nokey-offer-title">Chat with an AI that runs on your device</p>
        <p class="nokey-offer-text">No key, no account, no cost. It downloads once; after that, your messages never leave this device.</p>
        <div class="nokey-choices"></div>
        <button type="button" class="nokey-later">Not now</button>
      </div>
      <button type="button" class="nokey-turn-on" hidden>Turn on on-device AI</button>
      <p class="nokey-advice" hidden><span></span> <button type="button" class="nokey-advice-switch"></button></p>`;
    (target || document.body).append(root);
    NoKey.ui = {
      root: root,
      line: root.querySelector(".nokey-line"),
      bar: root.querySelector(".nokey-bar span"),
      offer: root.querySelector(".nokey-offer"),
      turnOn: root.querySelector(".nokey-turn-on"),
      advice: root.querySelector(".nokey-advice"),
      settings: null,
    };
    NoKey.ui.turnOn.addEventListener("click", () => NoKey.offer());
    NoKey.setState("idle", navigator.gpu ? "On-device AI · getting ready…" : "On-device AI needs WebGPU");
    NoKey.addStyles();
  }

  /**
   * Show the model settings: the model in use, a switch, and a delete button.
   *
   * :param container: The element to render into, or undefined to refresh the last one.
   */
  static renderSettings(container) {
    if (container) {
      NoKey.ui.settings = container;
    }
    const target = NoKey.ui && NoKey.ui.settings;
    if (!target) {
      return;
    }
    target.replaceChildren();
    if (NoKey.device && !NoKey.device.supported) {
      const none = document.createElement("p");
      none.className = "nokey-settings-current";
      none.textContent = NoKey.unsupportedText(NoKey.device.reason);
      target.append(none);
      return;
    }
    const info = NoKey.MODELS[NoKey.model];
    const current = document.createElement("p");
    current.className = "nokey-settings-current";
    const where = NoKey.sharedStorage()
      ? "stored once for every site that uses NoKey (Cross-Origin Storage)"
      : "stored for this site in this browser";
    current.textContent = `On-device model: ${info.label} (${(info.sizeMB / 1000).toFixed(2)} GB, ${where}). Your messages stay on this device.`;
    const facts = document.createElement("p");
    facts.className = "nokey-settings-facts";
    const parts = [];
    if (NoKey.device && NoKey.device.gpu) {
      parts.push(`GPU: ${NoKey.device.gpu}`);
    }
    if (NoKey.speed) {
      parts.push(`speed: reads ${NoKey.speed.prefill} and writes ${NoKey.speed.decode} tokens per second`);
    }
    facts.textContent = parts.join(" · ");
    const models = document.createElement("div");
    models.className = "nokey-settings-models";
    const ids = NoKey.device ? NoKey.device.models : Object.keys(NoKey.MODELS);
    for (const id of ids) {
      const entry = NoKey.MODELS[id];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nokey-choice";
      button.setAttribute("aria-pressed", String(id === NoKey.model));
      const name = document.createElement("strong");
      name.textContent = entry.label;
      const meta = document.createElement("span");
      meta.textContent = `${(entry.sizeMB / 1000).toFixed(2)} GB · ${entry.note}`;
      button.append(name, meta);
      button.addEventListener("click", () => NoKey.switchModel(id));
      models.append(button);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "nokey-delete";
    remove.textContent = "Delete the model from this device";
    remove.addEventListener("click", () => NoKey.deleteModel());
    target.append(current, facts, models, remove);
  }


  /**
   * Add NoKey's styles once. Sites can restyle the .nokey classes.
   */
  static addStyles() {
    if (document.querySelector("style[data-nokey]")) {
      return;
    }
    const style = document.createElement("style");
    style.dataset.nokey = "";
    style.textContent = `
.nokey { font-size: 13px; line-height: 1.45; }
.nokey-floating { position: fixed; left: 16px; bottom: 16px; z-index: 50; max-width: min(380px, calc(100vw - 32px));
  padding: 10px 14px; border-radius: 14px; background: #1f1a17; color: #f6efe7; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.nokey-status { display: flex; gap: 8px; align-items: center; }
.nokey-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #9ca3af; }
.nokey[data-state="ready"] .nokey-dot { background: #22c55e; }
.nokey[data-state="loading"] .nokey-dot, .nokey[data-state="warming"] .nokey-dot,
.nokey[data-state="thinking"] .nokey-dot, .nokey[data-state="offer"] .nokey-dot { background: #f59e0b; }
.nokey[data-state="error"] .nokey-dot, .nokey[data-state="unsupported"] .nokey-dot { background: #ef4444; }
.nokey-bar { height: 4px; margin-top: 6px; border-radius: 999px; background: rgba(127,127,127,.25); overflow: hidden; }
.nokey-bar span { display: block; height: 100%; width: 0; background: #22c55e; transition: width .3s; }
.nokey [hidden] { display: none !important; }
.nokey-offer-title { margin: 10px 0 2px; font-weight: 700; font-size: 14px; }
.nokey-offer-text { margin: 0 0 10px; opacity: .8; }
.nokey-choices, .nokey-settings-models { display: grid; gap: 8px; margin-bottom: 8px; }
.nokey-choice { display: grid; gap: 2px; width: 100%; padding: 10px 12px; text-align: left; font: inherit; cursor: pointer;
  border-radius: 12px; border: 1px solid rgba(127,127,127,.35); background: transparent; color: inherit; }
.nokey-choice span { opacity: .75; font-size: 12px; }
.nokey-choice[data-recommended="true"], .nokey-choice[aria-pressed="true"] { border-color: #22c55e; box-shadow: 0 0 0 1px #22c55e inset; }
.nokey-later, .nokey-turn-on, .nokey-delete { font: inherit; cursor: pointer; padding: 6px 2px; border: 0; background: none; color: inherit; text-decoration: underline; }
html.nokey-busy *:not(.nokey-live, .nokey-live *), html.nokey-busy *:not(.nokey-live, .nokey-live *)::before, html.nokey-busy *:not(.nokey-live, .nokey-live *)::after { animation-play-state: paused !important; }
.nokey-advice { margin: 8px 0 0; }
.nokey-advice-switch { font: inherit; font-weight: 700; cursor: pointer; padding: 4px 10px; border-radius: 999px; border: 1px solid currentColor; background: transparent; color: inherit; }
.nokey-settings-facts { opacity: .75; font-size: 12px; margin: 0 0 10px; }
`;
    document.head.append(style);
  }
}
