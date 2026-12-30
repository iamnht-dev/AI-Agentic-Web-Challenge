// NoKey: lets an open agentic website run its agents on a model in the visitor's own
// browser, with no API key, no server and no cost.
//
// The site points its default LLM router at a path on itself, such as "./nokey/v1",
// and installs NoKey before the agent runtime boots: it loads boot.js, which calls
// NoKey.install() with default options, or calls NoKey.install() itself. NoKey then
// answers the runtime's OpenAI-compatible requests to that path in the page itself: it
// runs a small open model with WebGPU in a Web Worker (WebLLM), and translates tool
// calls. Nothing about the conversation leaves the device. The runtime is not changed:
// to it, NoKey is one more OpenAI-compatible router.
//
// This file is NoKey's public interface. It looks after the model, from the offer to
// download it to deleting it, and leaves the rest to the modules under src/:
//   core/      the router, the session, the warmup, the responder and the generator,
//              which answer the runtime's requests
//   engine/    the device check, and loading, unloading and deleting the model
//   prompt/    the runtime's messages as the model's prompt, and its answers read back
//   protocol/  the answers as server-sent events, and the model's raw answers
import { Responder } from "./src/core/responder.js";
import { Router } from "./src/core/router.js";
import { Session } from "./src/core/session.js";
import { promptKey, readPrimeFile, warmup } from "./src/core/warmup.js";
import { Device } from "./src/engine/device.js";
import { Loader } from "./src/engine/loader.js";
import { DEFAULT_MODEL, MODELS } from "./src/engine/models.js";
import { Panel } from "./src/ui/panel.js";
import { Settings } from "./src/ui/settings.js";
import { Status } from "./src/ui/status.js";

/**
 * Answers model requests for a path on the site with a model running in the browser.
 */
export class NoKey {
  /**
   * The models NoKey offers, best first, from src/engine/models.js. A site can name one
   * in install()'s model option.
   */
  static MODELS = MODELS;

  static #STORAGE_KEY = "nokey-model";

  /**
   * install()'s options, and the model to use. explicitChoice is true when the visitor
   * chose the model, on this visit or an earlier one.
   */
  static #options = {};
  static #model = DEFAULT_MODEL;
  static #explicitChoice = false;

  /**
   * The engine once the model is loaded, the load while it runs, the download's
   * progress, and the last error.
   */
  static #engine = null;
  static #loading = null;
  static #percent = 0;
  static #error = "";

  /**
   * What NoKey learned about this device, the model's measured speed, and how long the
   * model took to read the site's instructions.
   */
  static #device = null;
  static #speed = null;
  static #warmSeconds = null;

  /**
   * The conversation, and the responder that answers its requests. The router, which
   * hands the responder each request, comes with install(), as it wraps window.fetch.
   */
  static #session = new Session();
  static #responder = new Responder({
    session: NoKey.#session,
    engine: () => NoKey.#engine,
    model: () => NoKey.#model,
    notReady: () => {
      if (NoKey.state === "declined") {
        NoKey.#offer();
      }
      return NoKey.#notReadyText();
    },
    readyText: () => NoKey.#readyText(),
    failed: (message) => {
      NoKey.#error = message;
    },
    restart: () => NoKey.#restart(),
    abandoned: (engine) => {
      if (NoKey.#engine !== engine) return;
      NoKey.#engine = null;
      NoKey.#loading = null;
      NoKey.#session.prime = null;
      NoKey.#session.transcript = [];
      NoKey.#session.cachedTokens = 0;
      NoKey.#recovery = Loader.unload(engine);
      Status.setState("error", "The model was stopped. Send a new message to restart it, or use the page controls.");
    },
  });
  static #router = null;
  static #recovery = null;

  /**
   * Where the model is: idle, unsupported, offer, declined, loading, warming, ready,
   * thinking or error. src/ui/status.js keeps it and tells the page when it changes.
   *
   * :return: The state.
   */
  static get state() {
    return Status.state;
  }

  /**
   * What NoKey learned about this device.
   *
   * :return: What Device.inspect() found, or null before it ran.
   */
  static get device() {
    return NoKey.#device;
  }

  /**
   * How long the model took to read the site's instructions while the page loaded.
   *
   * :return: The seconds, or null until it has read them.
   */
  static get warmSeconds() {
    return NoKey.#warmSeconds;
  }

  /**
   * Every generation in this tab, for measurements: every message it read, as [{role,
   * content}], the model's raw answer, the cache's use, its seconds and token counts,
   * its kind and answer, and the guard that acted on it; with a lookup's arguments,
   * names and records, the reply check's verdict, and the reply sent, when it has them.
   * src/core/answer-loop.js describes each field.
   *
   * :return: The steps, oldest first.
   */
  static get steps() {
    return NoKey.#responder.steps;
  }

  /**
   * The conversation, for measurements: NoKey.session.index.summary() describes the
   * Data_Index, the lists of records NoKey found in the site's data.
   *
   * :return: The Session. Read it, but do not change it.
   */
  static get session() {
    return NoKey.#session;
  }

  /**
   * The examples the site gave install(), for the Evaluation_Harness's check that none
   * holds the text of a test question (Requirement 1.5).
   *
   * :return: A deep copy of install()'s examples option, so a reader cannot change what
   *   the model is shown, or [] when the site gave none.
   */
  static get examples() {
    const examples = NoKey.#options.examples;
    return examples === undefined || examples === null ? [] : structuredClone(examples);
  }

  // ----- Setup -----------------------------------------------------------------------

  /**
   * Start answering requests for the router path. Call it before the runtime boots.
   * NoKey installs once: later calls do nothing.
   *
   * :param options: mount, an element or selector to show NoKey's status and download
   *   offer in (a floating panel when left out); prime, the URL of the site's prime file;
   *   readAhead, an async function that returns facts that do not change during a
   *   visit, as {tool, note, result}, for the model to read before the first message;
   *   contextNote, a function (message, language) that returns a short note to add to
   *   each new visitor message, such as the current order and the facts that answer
   *   it; examples, examples of good answers for small models; model, to choose a model
   *   from MODELS.
   */
  static install(options = {}) {
    if (typeof window === "undefined" || NoKey.#router) {
      return;
    }
    NoKey.#options = options;
    NoKey.#session.options = options;
    let saved = null;
    try {
      saved = localStorage.getItem(NoKey.#STORAGE_KEY);
    } catch {
      // Storage can be off; the default model is used then.
    }
    const asked = new URLSearchParams(location.search).get("nokey-model");
    for (const choice of [asked, saved, options.model]) {
      if (choice && Object.hasOwn(MODELS, choice)) {
        NoKey.#model = choice;
        NoKey.#explicitChoice = choice === asked || choice === saved;
        break;
      }
    }
    NoKey.#router = new Router({
      nativeFetch: window.fetch.bind(window),
      respond: async (init, receivedAt) => {
        const recovery = NoKey.#recovery;
        if (recovery && !init?.signal?.aborted) {
          await recovery;
          if (NoKey.#recovery === recovery) {
            try { await NoKey.#ready(false); NoKey.#recovery = null; } catch { /* Settings allow another try. */ }
          }
        }
        return NoKey.#responder.chat(init, receivedAt);
      },
    });
    window.fetch = (input, init) => NoKey.#router.fetch(input, init);
    // Reachable from the browser console, to see each step's timing.
    window.NoKey = NoKey;
    Panel.mount(options.mount, () => NoKey.#offer());
    if (options.prime) {
      readPrimeFile(NoKey.#session, NoKey.#router.nativeFetch, options.prime);
    }
    // Wait until the page has loaded, so this never slows the page down.
    const prepare = () => setTimeout(() => NoKey.#prepare(), 300);
    if (document.readyState === "complete") {
      prepare();
    } else {
      window.addEventListener("load", prepare, {once: true});
    }
  }

  /**
   * Start a model that is already in this browser, or offer to download one.
   */
  static async #prepare() {
    NoKey.#device = await Device.inspect();
    if (!NoKey.#device.supported) {
      Status.setState("unsupported", Device.unsupportedText(NoKey.#device.reason));
      return;
    }
    if (!NoKey.#explicitChoice || !Object.hasOwn(MODELS, NoKey.#model)) {
      NoKey.#model = NoKey.#device.recommended;
    }
    try {
      const webllm = await Loader.webllm();
      const candidates = NoKey.#explicitChoice ? [NoKey.#model] : [NoKey.#model, ...NoKey.#device.models];
      for (const id of candidates) {
        if (await Loader.isCached(webllm, id, NoKey.#device)) {
          NoKey.#model = id;
          NoKey.#ready().catch(() => {});
          return;
        }
      }
      NoKey.#offer();
    } catch (error) {
      NoKey.#error = error.message;
      Status.setState("error", `On-device AI could not start: ${error.message}`);
    }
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
  static async #offer() {
    Status.setState("offer", "Choose a model to chat with no key.");
    const chosen = await Panel.askToDownload(NoKey.#device, NoKey.#model);
    if (chosen) {
      NoKey.#choose(chosen);
      NoKey.#ready().catch(() => {});
    } else {
      Status.setState("declined", "On-device AI is off. You can still order with the page's buttons.");
      Panel.ui.turnOn.hidden = false;
    }
  }

  /**
   * Keep the visitor's choice of model.
   *
   * :param id: The model's id.
   */
  static #choose(id) {
    NoKey.#model = id;
    NoKey.#explicitChoice = true;
    try {
      localStorage.setItem(NoKey.#STORAGE_KEY, id);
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
  static #notReadyText() {
    const label = MODELS[NoKey.#model].label;
    if (NoKey.state === "loading" || NoKey.state === "warming") {
      return `⏳ The on-device AI (${label}) is still getting ready: ${NoKey.#percent}%. Please send your message again in a moment. · AI đang chuẩn bị trên máy bạn, bạn gửi lại sau giây lát nhé.`;
    }
    if (NoKey.state === "error") {
      return `The on-device AI could not start: ${NoKey.#error}. You can still order with the page's buttons.`;
    }
    return "This assistant runs on your own device, with no key and no account. Choose a model above the chat (it downloads once), then send your message again. · Trợ lý chạy ngay trên máy bạn: chọn model phía trên khung chat rồi gửi lại tin nhắn.";
  }

  /**
   * The status line once the model is ready.
   *
   * :return: The text.
   */
  static #readyText() {
    return `AI on your device · ${MODELS[NoKey.#model].label} · no key, nothing sent`;
  }

  // ----- Loading the model -----------------------------------------------------------

  /**
   * Load the model once.
   *
   * :param warm: False to leave out the warmup once the model is loaded.
   * :return: A promise of the engine.
   */
  static #ready(warm = true) {
    if (NoKey.#engine) {
      return Promise.resolve(NoKey.#engine);
    }
    if (!NoKey.#loading) {
      NoKey.#loading = NoKey.#load(warm).catch((error) => {
        NoKey.#loading = null;
        throw error;
      });
    }
    return NoKey.#loading;
  }

  /**
   * Download the model if needed, and start the engine in a worker. Only call it once
   * the model is cached or the visitor has chosen it.
   *
   * :param warm: False to leave out the warmup once the model is loaded.
   * :return: A promise of the engine.
   */
  static async #load(warm = true) {
    NoKey.#percent = 0;
    Panel.ui.turnOn.hidden = true;
    Panel.ui.offer.hidden = true;
    const webllm = await Loader.webllm();
    const id = NoKey.#model;
    const device = NoKey.#device;
    const info = MODELS[id];
    const cached = await Loader.isCached(webllm, id, device);
    const verb = cached ? "Starting" : "Downloading";
    Status.setState("loading", `${verb} ${info.label}…`, 0);
    try {
      const engine = await Loader.load(webllm, id, device, (progress) => {
        // WebLLM reports downloading and then compiling; never let the bar go back.
        NoKey.#percent = Math.max(NoKey.#percent, Math.round(progress * 100));
        Status.setState("loading", `${verb} ${info.label} · ${NoKey.#percent}%`, NoKey.#percent);
      });
      NoKey.#engine = engine;
      Status.setState("ready", NoKey.#readyText());
      if (warm) {
        NoKey.#warm();
      }
      return engine;
    } catch (error) {
      NoKey.#error = error.message;
      Status.setState("error", `On-device AI could not start: ${error.message}`);
      throw error;
    }
  }

  /**
   * Have the model read the site's instructions in the background, in its turn in the
   * router's queue. src/core/warmup.js does the reading.
   */
  static #warm() {
    warmup(NoKey.#session, () => NoKey.#engine, NoKey.#options, {
      router: NoKey.#router,
      model: () => NoKey.#model,
      readyText: () => NoKey.#readyText(),
      primed: (seconds, usage) => {
        NoKey.#warmSeconds = seconds;
        NoKey.#measure(usage);
      },
    });
  }

  /**
   * Keep the model's measured speed, and suggest a lighter model when it is slow.
   *
   * :param usage: The usage of a step that read many tokens.
   */
  static #measure(usage) {
    const measured = Loader.measure(usage, NoKey.#device, NoKey.#model);
    if (!measured) {
      return;
    }
    NoKey.#speed = measured.speed;
    Panel.showAdvice(measured.lighter, NoKey.#model, (id) => NoKey.switchModel(id));
    NoKey.renderSettings();
  }

  /**
   * Replace the engine after a generation failed on it: one whose WebAssembly aborted,
   * as WebLLM's grammar engine does when it runs out of memory, fails or hangs on every
   * later call. The model starts again from the browser's cache, with no warmup, since
   * the conversation's next generation reads it all again. After the GPU device was
   * lost, the browser may find no GPU for a few seconds, so a start that fails is tried
   * again after a wait (Loader.retry).
   *
   * :return: A promise of the new engine.
   */
  static async #restart() {
    const engine = NoKey.#engine;
    NoKey.#engine = null;
    NoKey.#loading = null;
    await Loader.unload(engine);
    return Loader.retry(() => NoKey.#ready(false));
  }

  /**
   * Stop the model and forget its cache, before switching or deleting it.
   */
  static async #unload() {
    NoKey.#recovery = null;
    const engine = NoKey.#engine;
    NoKey.#engine = null;
    NoKey.#loading = null;
    NoKey.#session.clear();
    await Loader.unload(engine);
  }

  /**
   * Switch to another model, downloading it if needed. The visitor chose it, so this is
   * their consent.
   *
   * :param id: The model's id.
   */
  static async switchModel(id) {
    if (!Object.hasOwn(MODELS, id) || (id === NoKey.#model && NoKey.#engine)) {
      return;
    }
    await NoKey.#unload();
    NoKey.#choose(id);
    NoKey.renderSettings();
    NoKey.#ready().catch(() => {});
  }

  /**
   * Delete the model from this browser, and offer the download again.
   */
  static async deleteModel() {
    const id = NoKey.#model;
    await NoKey.#unload();
    const webllm = await Loader.webllm();
    await Loader.delete(webllm, id, NoKey.#device);
    try {
      localStorage.removeItem(NoKey.#STORAGE_KEY);
      localStorage.removeItem(promptKey(NoKey.#model));
    } catch {
      // Nothing was stored.
    }
    NoKey.#explicitChoice = false;
    NoKey.renderSettings();
    NoKey.#offer();
  }

  // ----- The settings ----------------------------------------------------------------

  /**
   * Show the model settings: the model in use, a switch, and a delete button.
   *
   * :param container: The element to render into, or undefined to refresh the last one.
   */
  static renderSettings(container) {
    Settings.render(container, {
      model: NoKey.#model,
      device: NoKey.#device,
      speed: NoKey.#speed,
      onSwitch: (id) => NoKey.switchModel(id),
      onDelete: () => NoKey.deleteModel(),
    });
  }

  static {
    // Each "nokey:state" event names the model in use at the moment it is sent.
    Status.model = () => NoKey.#model;
  }
}
