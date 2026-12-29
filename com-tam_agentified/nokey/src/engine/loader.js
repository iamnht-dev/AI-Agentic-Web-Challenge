// Downloads, starts, stops and deletes the model with WebLLM, and reads its speed.
//
// The model is downloaded once, only after the visitor agrees, and kept in the browser:
// in Cross-Origin Storage when the browser has it, so every site that uses NoKey shares
// one copy, or else in this site's own cache. The engine runs in a Web Worker,
// worker.js, so the model never blocks the page.
import { Device } from "./device.js";
import { CONTEXT, SLOW_DECODE, SLOW_PREFILL } from "./models.js";

/**
 * Loads a model into a WebLLM engine, unloads and deletes it, and reads its speed.
 */
export class Loader {
  /**
   * Load WebLLM. Its file is large, so NoKey imports it only when it needs it, after the
   * page has loaded.
   *
   * :return: A promise of the WebLLM module.
   */
  static webllm() {
    return import("../../vendor/web-llm.js");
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
    return Loader.sharedStorage() ? {...webllm.prebuiltAppConfig, cacheBackend: "cross-origin"} : undefined;
  }

  /**
   * Tell whether this browser already holds a model, so it can start with no download.
   *
   * :param webllm: The WebLLM module, from webllm().
   * :param id: The model's id in MODELS.
   * :param device: What Device.inspect() found, or null before it ran.
   * :return: A promise of true when the model is in the browser's cache.
   */
  static isCached(webllm, id, device) {
    return webllm.hasModelInCache(Device.engineId(id, device), Loader.appConfig(webllm)).catch(() => false);
  }

  /**
   * Start a model in a WebLLM engine, downloading it first when the browser does not
   * hold it. Only call it once the model is cached or the visitor has chosen it.
   *
   * :param webllm: The WebLLM module, from webllm().
   * :param id: The model's id in MODELS.
   * :param device: What Device.inspect() found, or null before it ran.
   * :param onProgress: Receives how far WebLLM is, from 0 to 1, as it downloads and then
   *   compiles the model.
   * :return: A promise of the engine.
   */
  static async load(webllm, id, device, onProgress) {
    const engineId = Device.engineId(id, device);
    const appConfig = Loader.appConfig(webllm);
    const progress = {
      appConfig: appConfig,
      initProgressCallback: (report) => onProgress(report.progress || 0),
    };
    const params = new URLSearchParams(location.search);
    const asked = Number(params.get("nokey-context"));
    const chatOptions = {
      context_window_size: Number.isInteger(asked) && asked >= 2048 ? asked : CONTEXT,
    };
    // Cross-Origin Storage is the page's, not the worker's, so the engine then runs on
    // the page. ?nokey-worker=0 does the same, to compare speeds.
    const onPage = params.get("nokey-worker") === "0" || !!appConfig;
    const engine = onPage
      ? await webllm.CreateMLCEngine(engineId, progress, chatOptions)
      : await webllm.CreateWebWorkerMLCEngine(new Worker(new URL("../../worker.js", import.meta.url), {type: "module"}), engineId, progress, chatOptions);
    if (params.get("nokey-debug") === "1") {
      engine.setLogLevel("INFO");
    }
    return engine;
  }

  /**
   * The most milliseconds unload() waits for an engine to unload.
   */
  static UNLOAD_MS = 5000;

  /**
   * Stop an engine and free the GPU memory its model holds, then end its worker when it
   * runs in one. An engine that failed may never answer, as one whose WebAssembly
   * aborted, so the wait for it to unload is at most ms.
   *
   * :param engine: The engine, or null when none runs.
   * :param ms: The most milliseconds to wait for the engine to unload.
   * :return: A promise that settles once the engine is stopped, after ms at most.
   */
  static async unload(engine, ms = Loader.UNLOAD_MS) {
    if (!engine) {
      return;
    }
    let timer = null;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    const unloaded = Promise.resolve().then(() => engine.unload()).catch(() => {});
    await Promise.race([unloaded, late]);
    clearTimeout(timer);
    try {
      engine.worker?.terminate?.();
    } catch {
      // The worker has already ended.
    }
  }

  /**
   * How many times retry() starts an engine, and the milliseconds it waits after the
   * first failed try, twice as long after the second. After the GPU device is lost, as
   * when another program takes the GPU, the browser can find no GPU adapter for a while
   * ("Unable to find a compatible GPU").
   */
  static START_TRIES = 3;
  static START_WAIT_MS = 4000;

  /**
   * Start an engine, trying again after a wait when it fails.
   *
   * :param start: Starts the engine: a function that gives a promise of it.
   * :param tries: The most tries.
   * :param waitMs: The wait after the first failed try; the n-th waits n times as long.
   * :param sleep: Waits the milliseconds it is given, for tests.
   * :return: A promise of the engine.
   * :raises: The last try's error, when no try started an engine.
   */
  static async retry(start, tries = Loader.START_TRIES, waitMs = Loader.START_WAIT_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    let failure = null;
    for (let tried = 0; tried < tries; tried += 1) {
      if (tried > 0) {
        await sleep(waitMs * tried);
      }
      try {
        return await start();
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  /**
   * Delete a model from this browser.
   *
   * :param webllm: The WebLLM module, from webllm().
   * :param id: The model's id in MODELS.
   * :param device: What Device.inspect() found, or null before it ran.
   * :return: A promise that settles once the model is deleted, or deleting it failed.
   */
  static delete(webllm, id, device) {
    return webllm.deleteModelAllInfoInCache(Device.engineId(id, device), Loader.appConfig(webllm)).catch(() => {});
  }

  /**
   * Read the model's speed from a step's usage, and choose a lighter model to suggest
   * when it is slow.
   *
   * :param usage: The usage of a step that read many tokens.
   * :param device: What Device.inspect() found, or null.
   * :param model: The id of the model that ran the step.
   * :return: {speed, lighter}: the speed as {prefill, decode}, in tokens per second, and
   *   the next lighter model that fits the device when the model reads slower than
   *   SLOW_PREFILL or writes slower than SLOW_DECODE, else null. Null when the usage
   *   has no speed.
   */
  static measure(usage, device, model) {
    const extra = usage && usage.extra ? usage.extra : null;
    if (!extra) {
      return null;
    }
    const speed = {
      prefill: Math.round(extra.prefill_tokens_per_s || 0),
      decode: Math.round(extra.decode_tokens_per_s || 0),
    };
    const lighter = device ? device.models.slice(device.models.indexOf(model) + 1)[0] : null;
    const slow = speed.prefill < SLOW_PREFILL || speed.decode < SLOW_DECODE;
    return {speed: speed, lighter: slow && lighter ? lighter : null};
  }
}
