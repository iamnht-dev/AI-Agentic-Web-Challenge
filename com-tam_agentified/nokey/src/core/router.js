// NoKey's router: it stands in for window.fetch, answers the requests the runtime sends
// to NoKey's path, and passes every other request on unchanged.
//
// The engine answers one request at a time, so chat requests wait in a queue: the next
// one starts once the answer before it is complete. NoKey's own work on the model, such
// as reading the site's instructions while the page loads, waits its turn in the same
// queue.

/**
 * Answers fetch() calls to the router path, one chat request at a time.
 */
export class Router {
  /**
   * The router path, the same one the manifest's llm_router.base_url names.
   */
  static PATH = "/nokey/v1";

  /**
   * :param nativeFetch: The browser's own fetch(), bound to window, for every request
   *   that is not for NoKey.
   * :param respond: Answers one chat-completions request, given fetch()'s init and the
   *   time it came (performance.now()), with a promise of {response, done}: the
   *   response, and a promise that settles when the answer is complete.
   */
  constructor({nativeFetch, respond}) {
    this.nativeFetch = nativeFetch;
    this.respond = respond;

    /**
     * Requests wait here, so the engine answers one at a time.
     */
    this.queue = Promise.resolve();
  }

  /**
   * Find which NoKey endpoint a request is for.
   *
   * :param input: fetch()'s first argument.
   * :return: "chat", "models", or null for a request NoKey leaves alone.
   */
  handles(input) {
    let url = null;
    try {
      url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
    } catch {
      return null;
    }
    if (url.origin !== location.origin) {
      return null;
    }
    if (url.pathname.endsWith(`${Router.PATH}/chat/completions`)) {
      return "chat";
    }
    if (url.pathname.endsWith(`${Router.PATH}/models`)) {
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
  fetch(input, init) {
    const endpoint = this.handles(input);
    if (endpoint === null) {
      return this.nativeFetch(input, init);
    }
    if (endpoint === "models") {
      return Promise.resolve(new Response(JSON.stringify({object: "list", data: []}), {
        status: 200,
        headers: {"Content-Type": "application/json"},
      }));
    }
    // The response comes back as soon as the model starts writing, but the next request
    // waits until this one's answer is complete. respond() gets the time the request
    // came, since its turn's time budget runs while it waits.
    const receivedAt = performance.now();
    const job = this.queue.then(() => this.respond(init, receivedAt));
    this.queue = job.then((started) => started.done).catch(() => {});
    return job.then((started) => started.response);
  }

  /**
   * Run a task of NoKey's own on the model in the queue: after every request and task
   * before it, and before every one after it.
   *
   * :param task: An async function.
   */
  schedule(task) {
    const job = this.queue.then(task);
    this.queue = job.catch(() => {});
  }
}
