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
// browser's cache. A visitor who adds their own key in the runtime's settings uses
// their provider instead, as before.
import { AnswerMemory, EventStream, ToolPrompt } from "./translate.js";

/**
 * Answers model requests for a path on the site with a model running in the browser.
 */
export class NoKey {
  /**
   * The models NoKey offers, smallest first. sizeMB is the download, vramMB what the GPU needs.
   */
  static MODELS = {
    "Qwen3-4B-q4f16_1-MLC": {
      label: "Qwen3 4B",
      sizeMB: 2400,
      vramMB: 3430,
      note: "best answers",
    },
    "Qwen3-1.7B-q4f16_1-MLC": {
      label: "Qwen3 1.7B",
      sizeMB: 1100,
      vramMB: 2040,
      note: "smaller download, more mistakes",
    },
  };

  /**
   * The model used when the site and the visitor pick none. On a 4 GB laptop GPU it
   * picked the right dish for every person in our group-order test; the 1.7B model
   * mixed up two of three.
   */
  static DEFAULT_MODEL = "Qwen3-4B-q4f16_1-MLC";

  /**
   * Where the visitor's choice of model is kept in this browser.
   */
  static STORAGE_KEY = "nokey-model";

  /**
   * The router path, the same one the manifest's llm_router.base_url names.
   */
  static PATH = "/nokey/v1";

  /**
   * Context window for the model, in tokens. A larger window does not fit next to the
   * 4B model on a 4 GB GPU, and spilling out of GPU memory made it three times slower.
   * Sites keep their prompt small enough for it (see the README).
   */
  static CONTEXT = 4096;

  /**
   * The longest answer, in tokens.
   */
  static MAX_ANSWER_TOKENS = 900;

  /**
   * The browser's own fetch, kept before NoKey wraps it.
   */
  static nativeFetch = null;

  /**
   * The WebLLM engine once it is loaded, and the promise of it while it loads.
   */
  static engine = null;
  static loading = null;

  /**
   * The model in use.
   */
  static model = NoKey.DEFAULT_MODEL;

  /**
   * Where the model is: idle, unsupported, offer, declined, loading, ready or error,
   * with the download's progress and the last error.
   */
  static state = "idle";
  static percent = 0;
  static error = "";

  /**
   * Requests wait here, so the engine answers one at a time.
   */
  static queue = Promise.resolve();

  /**
   * The status panel's elements.
   */
  static panel = null;

  /**
   * Counters for the status panel.
   */
  static stats = {
    requests: 0,
    lastSeconds: 0,
    repeats: 0,
  };

  /**
   * The panel's seconds counter while the model works.
   */
  static ticker = null;

  /**
   * Start answering requests for the router path. Call it before the runtime boots.
   *
   * :param options: model, to choose a model from MODELS.
   */
  static install(options = {}) {
    if (typeof window === "undefined" || NoKey.nativeFetch) {
      return;
    }
    let saved = null;
    try {
      saved = localStorage.getItem(NoKey.STORAGE_KEY);
    } catch {
      // Storage can be off; the default model is used then.
    }
    for (const asked of [new URLSearchParams(location.search).get("nokey-model"), saved, options.model]) {
      if (asked && Object.hasOwn(NoKey.MODELS, asked)) {
        NoKey.model = asked;
        break;
      }
    }
    NoKey.nativeFetch = window.fetch.bind(window);
    window.fetch = NoKey.fetch;
    // Reachable from the browser console, to see each step's timing.
    window.NoKey = NoKey;
    NoKey.mountPanel();
    // Get the model ready before the visitor's first message: each message has 90
    // seconds in the runtime, and a first download takes about as long. Wait until the
    // page has loaded, so this never slows the page down.
    const prepare = () => setTimeout(NoKey.prepare, 800);
    if (document.readyState === "complete") {
      prepare();
    } else {
      window.addEventListener("load", prepare, {once: true});
    }
  }

  /**
   * Start a model that is already in the browser's cache, or offer to download one.
   */
  static async prepare() {
    if (!navigator.gpu) {
      NoKey.state = "unsupported";
      return;
    }
    try {
      const webllm = await import("./vendor/web-llm.js");
      // Start the chosen model when it is cached, or else any model that is.
      for (const id of [NoKey.model, ...Object.keys(NoKey.MODELS)]) {
        if (await webllm.hasModelInCache(id).catch(() => false)) {
          NoKey.model = id;
          NoKey.ready().catch(() => {});
          return;
        }
      }
      NoKey.offer();
    } catch (error) {
      NoKey.state = "error";
      NoKey.show("error", `On-device AI could not start: ${error.message}`);
    }
  }

  /**
   * Show the offer to download the model, and load it when the visitor agrees.
   */
  static async offer() {
    NoKey.state = "offer";
    const chosen = await NoKey.askToDownload();
    if (chosen) {
      NoKey.model = chosen;
      try {
        localStorage.setItem(NoKey.STORAGE_KEY, chosen);
      } catch {
        // The choice then lasts for this visit only.
      }
      NoKey.ready().catch(() => {});
    } else {
      NoKey.state = "declined";
      NoKey.show("idle", "On-device AI is off. Add your own key in ⚙ AI model settings, or turn it on here.");
      NoKey.panel.turnOn.hidden = false;
    }
  }

  /**
   * What the assistant says while the model is not ready, in place of an answer, so
   * the visitor knows what to do and the message does not wait out its time limit.
   *
   * :return: The text.
   */
  static notReadyText() {
    const label = NoKey.MODELS[NoKey.model].label;
    if (NoKey.state === "loading") {
      return `⏳ The on-device AI (${label}) is still loading: ${NoKey.percent}%. It runs on your own device, so it needs a moment the first time. Please send your message again when the NoKey panel says **Ready**.`;
    }
    if (NoKey.state === "error") {
      return `The on-device AI could not start: ${NoKey.error}. You can still add your own AI provider key in ⚙ AI model settings.`;
    }
    return `This assistant can run on your own device, with no key and no account. Choose a model in the NoKey panel (it downloads once), then send your message again. Or add your own AI provider key in ⚙ AI model settings.`;
  }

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
      return Promise.resolve(NoKey.json({object: "list", data: []}));
    }
    const job = NoKey.queue.then(() => NoKey.chat(init));
    // A failed request must not stop the ones after it.
    NoKey.queue = job.catch(() => {});
    return job;
  }

  /**
   * Make a JSON response.
   *
   * :param value: The body.
   * :return: The response.
   */
  static json(value) {
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: {"Content-Type": "application/json"},
    });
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
   * Answer one chat-completions request with the local model.
   *
   * :param init: The request's init, with its JSON body and signal.
   * :return: A promise of a streamed response, or a refusal.
   */
  static async chat(init) {
    if (!navigator.gpu) {
      return NoKey.refusal("This browser can't run an AI model on its own: it has no WebGPU. "
        + "Use a recent Chrome or Edge on a computer, or add your own AI provider key in ⚙ AI model settings.");
    }
    let request = null;
    try {
      request = JSON.parse(init && init.body ? init.body : "{}");
    } catch {
      return NoKey.refusal("NoKey could not read this request.");
    }
    const engine = NoKey.engine;
    if (!engine) {
      // A download can take longer than the runtime gives one message, so answer at
      // once with what to do instead of waiting.
      if (NoKey.state === "declined") {
        NoKey.offer();
      }
      return NoKey.stream({kind: "reply", text: NoKey.notReadyText()}, null);
    }
    const tools = ToolPrompt.usableTools(request.tools);
    const messages = ToolPrompt.messages(request.messages, tools, NoKey.memory);
    const schema = ToolPrompt.answerSchema(tools);
    const signal = init && init.signal;
    const stop = () => engine.interruptGenerate();
    signal?.addEventListener("abort", stop, {once: true});
    const started = performance.now();
    NoKey.busy(true, started);
    let reply = null;
    try {
      reply = await NoKey.generate(engine, messages, schema);
      // A small model can call the same tool again and again. The result is already in
      // the conversation, so ask once more for a reply only.
      let answer = ToolPrompt.readAnswer(reply.choices[0].message.content, tools);
      if (answer.kind === "calls" && ToolPrompt.repeatsEarlierCall(request.messages, answer.calls)) {
        NoKey.stats.repeats += 1;
        reply = await NoKey.generate(engine, [...messages, {
          role: "user",
          content: "That tool already ran with these arguments, and its result is above. Do not call it again. Reply to the visitor now.",
        }], ToolPrompt.answerSchema([]));
      }
    } catch (error) {
      NoKey.show("error", `The on-device model failed: ${error.message}`);
      return NoKey.refusal(`The on-device model failed: ${error.message}`);
    } finally {
      NoKey.busy(false);
      signal?.removeEventListener("abort", stop);
    }
    if (signal?.aborted) {
      throw new DOMException("The request was stopped.", "AbortError");
    }
    NoKey.stats.requests += 1;
    NoKey.stats.lastSeconds = Math.round((performance.now() - started) / 100) / 10;
    const raw = reply.choices[0].message.content;
    const answer = ToolPrompt.readAnswer(raw, tools);
    const completionId = `nokey-${Date.now()}`;
    AnswerMemory.remember(NoKey.memory, answer, completionId, raw);
    const label = NoKey.MODELS[NoKey.model].label;
    NoKey.show("ready", answer.kind === "calls"
      ? `Ready · last step: ${answer.calls.map((call) => call.name).join(", ")} in ${NoKey.stats.lastSeconds}s`
      : `Ready · answered in ${NoKey.stats.lastSeconds}s`);
    const usage = reply.usage || null;
    const cache = NoKey.cacheCheck(messages);
    NoKey.previous = [...messages, {role: "assistant", content: raw}];
    NoKey.steps.push({
      cache: cache,
      seconds: NoKey.stats.lastSeconds,
      promptTokens: usage ? usage.prompt_tokens : null,
      answerTokens: usage ? usage.completion_tokens : null,
      prefillPerSecond: usage && usage.extra ? Math.round(usage.extra.prefill_tokens_per_s) : null,
      extra: usage ? usage.extra : null,
      answer: answer,
    });
    return NoKey.stream(answer, usage, label, completionId);
  }

  /**
   * The model's raw answers, sent back unchanged so the engine reuses its cache.
   */
  static memory = new Map();

  /**
   * Every answered step in this tab, for the developer panel and for measurements.
   */
  static steps = [];

  /**
   * The previous step's messages with the model's answer, to check the cache.
   */
  static previous = [];

  /**
   * Tell whether this step continues the previous one exactly, which lets the engine
   * reuse its cache, or where it first differs.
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
        let at = 0;
        while (at < a.content.length && a.content[at] === b.content[at]) {
          at += 1;
        }
        return `message ${index} (${b.role}) differs at ${at}: ${JSON.stringify(a.content.slice(at, at + 40))} vs ${JSON.stringify(b.content.slice(at, at + 40))}`;
      }
    }
    return "reused";
  }

  /**
   * Ask the model for one answer that matches the schema.
   *
   * :param engine: The WebLLM engine.
   * :param messages: The messages from ToolPrompt.messages().
   * :param schema: The JSON schema the answer must match.
   * :return: A promise of WebLLM's reply.
   */
  static generate(engine, messages, schema) {
    return engine.chat.completions.create({
      messages: messages,
      response_format: {
        type: "json_object",
        schema: JSON.stringify(schema),
      },
      extra_body: {
        enable_thinking: false,
      },
      temperature: 0.2,
      max_tokens: NoKey.MAX_ANSWER_TOKENS,
    });
  }

  /**
   * Mark the page busy while the model works, and count the seconds in the panel.
   *
   * The page's CSS animations, such as the chat's spinners, share the GPU with the
   * model, and on a laptop GPU they halved its speed in our measurements. So they pause
   * while the model works; the panel's counter shows the page is not stuck.
   *
   * :param on: True when the model starts, false when it ends.
   * :param started: performance.now() at the start, when on is true.
   */
  static busy(on, started) {
    document.documentElement.classList.toggle("nokey-busy", on);
    clearInterval(NoKey.ticker);
    if (on) {
      const tick = () => NoKey.show("thinking", `Thinking on this device… ${Math.round((performance.now() - started) / 1000)}s`);
      tick();
      NoKey.ticker = setInterval(tick, 1000);
    }
  }

  /**
   * Make a streamed response that the runtime reads like a provider's.
   *
   * :param answer: {kind: "calls", calls} or {kind: "reply", text}.
   * :param usage: Token counts to report, or null.
   * :param label: The model's label, or undefined when no model answered.
   * :param completionId: The answer's id, or undefined for a new one.
   * :return: The response.
   */
  static stream(answer, usage, label, completionId) {
    const model = label ? `nokey/${label}` : "nokey/not-ready";
    const events = EventStream.encode(answer, model, completionId || `nokey-${Date.now()}`, usage);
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
   * Load the model once, after the visitor agrees when it is not cached yet.
   *
   * :return: A promise of the engine.
   * :raises Error: When the visitor declines, or the model fails to load.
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
   * Download the model if needed, and start the engine in a worker. Only call it once
   * the model is cached or the visitor has agreed to the download.
   *
   * :return: A promise of the engine.
   */
  static async load() {
    NoKey.state = "loading";
    NoKey.percent = 0;
    NoKey.panel.turnOn.hidden = true;
    const webllm = await import("./vendor/web-llm.js");
    const info = NoKey.MODELS[NoKey.model];
    const cached = await webllm.hasModelInCache(NoKey.model).catch(() => false);
    const verb = cached ? "Starting" : "Downloading";
    NoKey.show("loading", `${verb} ${info.label}…`, 0);
    try {
      const progress = {
        initProgressCallback: (report) => {
          // WebLLM reports downloading and then compiling; never let the bar go back.
          NoKey.percent = Math.max(NoKey.percent, Math.round((report.progress || 0) * 100));
          NoKey.show("loading", `${verb} ${info.label}: ${NoKey.percent}%`, NoKey.percent);
        },
      };
      const asked = Number(new URLSearchParams(location.search).get("nokey-context"));
      const chatOptions = {
        context_window_size: Number.isInteger(asked) && asked >= 2048 ? asked : NoKey.CONTEXT,
      };
      // ?nokey-worker=0 runs the engine on the page itself, to compare speeds.
      const inWorker = new URLSearchParams(location.search).get("nokey-worker") !== "0";
      const engine = inWorker
        ? await webllm.CreateWebWorkerMLCEngine(new Worker(new URL("./worker.js", import.meta.url), {type: "module"}), NoKey.model, progress, chatOptions)
        : await webllm.CreateMLCEngine(NoKey.model, progress, chatOptions);
      if (new URLSearchParams(location.search).get("nokey-debug") === "1") {
        engine.setLogLevel("INFO");
      }
      NoKey.engine = engine;
      NoKey.state = "ready";
      NoKey.show("ready", `Ready · ${info.label} runs on this device. No key, nothing sent.`);
      return engine;
    } catch (error) {
      NoKey.state = "error";
      NoKey.error = error.message;
      NoKey.show("error", `On-device AI could not start: ${error.message}`);
      throw error;
    }
  }

  /**
   * Ask the visitor before the first download, with a choice of model.
   *
   * :return: A promise of the chosen model's id, or null when the visitor declines.
   */
  static askToDownload() {
    return new Promise((resolve) => {
      const card = NoKey.panel.ask;
      card.querySelector(".nokey-ask-text").textContent =
        "Chat without a key: download an AI model once and run the assistant on your own device. "
        + "No account, no cost, and your messages stay on this device.";
      const choices = card.querySelector(".nokey-choices");
      choices.replaceChildren();
      const answer = (value) => {
        card.hidden = true;
        resolve(value);
      };
      for (const [id, info] of Object.entries(NoKey.MODELS)) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = id === NoKey.model ? "nokey-yes" : "nokey-no";
        button.textContent = `${info.label} · ${(info.sizeMB / 1000).toFixed(1)} GB · ${info.note}`;
        button.onclick = () => answer(id);
        choices.append(button);
      }
      card.hidden = false;
      NoKey.panel.root.dataset.state = "asking";
      card.querySelector(".nokey-no.nokey-decline").onclick = () => answer(null);
      choices.firstChild.focus();
    });
  }

  /**
   * Add the status panel to the page.
   */
  static mountPanel() {
    const root = document.createElement("aside");
    root.className = "nokey-panel";
    root.dataset.state = "idle";
    root.setAttribute("aria-label", "On-device AI status");
    const head = document.createElement("div");
    head.className = "nokey-head";
    const badge = document.createElement("strong");
    badge.textContent = "NoKey";
    const line = document.createElement("span");
    line.className = "nokey-line";
    line.setAttribute("role", "status");
    line.textContent = navigator.gpu
      ? `On-device AI · ${NoKey.MODELS[NoKey.model].label} · loads on your first message`
      : "On-device AI needs WebGPU, which this browser lacks";
    head.append(badge, line);
    const bar = document.createElement("div");
    bar.className = "nokey-bar";
    bar.append(document.createElement("span"));
    const ask = document.createElement("div");
    ask.className = "nokey-ask";
    ask.hidden = true;
    const text = document.createElement("p");
    text.className = "nokey-ask-text";
    const choices = document.createElement("div");
    choices.className = "nokey-choices";
    const no = document.createElement("button");
    no.type = "button";
    no.className = "nokey-no nokey-decline";
    no.textContent = "Not now";
    ask.append(text, choices, no);
    const turnOn = document.createElement("button");
    turnOn.type = "button";
    turnOn.className = "nokey-yes nokey-turn-on";
    turnOn.textContent = "Turn on on-device AI";
    turnOn.hidden = true;
    turnOn.onclick = () => NoKey.offer();
    root.append(head, bar, ask, turnOn);
    bar.hidden = true;
    document.body.append(root);
    NoKey.panel = {
      root: root,
      line: line,
      bar: bar.firstChild,
      ask: ask,
      turnOn: turnOn,
    };
    NoKey.addStyles();
  }

  /**
   * Update the status panel.
   *
   * :param state: idle, asking, loading, thinking, ready or error.
   * :param text: The status line.
   * :param percent: The progress bar, or undefined to hide it.
   */
  static show(state, text, percent) {
    if (!NoKey.panel) {
      return;
    }
    NoKey.panel.root.dataset.state = state;
    NoKey.panel.line.textContent = text;
    NoKey.panel.bar.parentElement.hidden = percent === undefined;
    NoKey.panel.bar.style.width = `${percent || 0}%`;
  }

  /**
   * Add the status panel's styles once.
   */
  static addStyles() {
    const style = document.createElement("style");
    style.textContent = `
.nokey-panel { position: fixed; left: 16px; bottom: 16px; z-index: 50; max-width: min(420px, calc(100vw - 32px));
  padding: 10px 14px; border-radius: 16px; background: #1f1a17; color: #f6efe7;
  font: 500 13.5px/1.45 system-ui, sans-serif; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.nokey-head { display: flex; gap: 10px; align-items: baseline; }
.nokey-head strong { flex: none; padding: 1px 8px; border-radius: 999px; background: #3f6b2f; color: #fff; font-size: 12px; letter-spacing: .04em; }
.nokey-panel[data-state="thinking"] .nokey-head strong,
.nokey-panel[data-state="loading"] .nokey-head strong { background: #b7791f; }
.nokey-panel[data-state="error"] .nokey-head strong { background: #b42318; }
.nokey-bar { height: 6px; margin-top: 8px; border-radius: 999px; background: #3a322c; overflow: hidden; }
.nokey-bar span { display: block; height: 100%; width: 0; background: #7fb069; transition: width .3s; }
.nokey-ask p { margin: 10px 0 8px; }
.nokey-ask button { margin: 0 8px 8px 0; padding: 7px 14px; border: 0; border-radius: 999px; font: inherit; font-weight: 700; cursor: pointer; text-align: left; }
.nokey-choices { display: flex; flex-direction: column; align-items: flex-start; }
.nokey-yes { background: #7fb069; color: #14210f; }
.nokey-panel button { border: 0; }
.nokey-turn-on { margin-top: 8px; padding: 7px 14px; border-radius: 999px; font: inherit; font-weight: 700; cursor: pointer; }
.nokey-panel [hidden] { display: none !important; }
html.nokey-busy *, html.nokey-busy *::before, html.nokey-busy *::after { animation-play-state: paused !important; }
.nokey-no { background: transparent; color: #f6efe7; border: 1px solid #6b5e53 !important; }
`;
    document.head.append(style);
  }
}
