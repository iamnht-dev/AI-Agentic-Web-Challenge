// Checks that Loader.unload() stops an engine within its time limit and ends the
// engine's worker, also when the engine never answers, as one whose WebAssembly aborted.
// Stub engines take the place of WebLLM's.
// Run: npm test, or node --test nokey/tests/engine/loader.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Loader } from "../../src/engine/loader.js";

/**
 * A stub engine whose unload() settles as given, with a worker that counts its ends.
 *
 * :param unload: What unload() does.
 * :return: The engine, whose ended field counts the worker's terminate() calls.
 */
function stub(unload) {
  const engine = {
    unloads: 0,
    ended: 0,
    unload() {
      engine.unloads += 1;
      return unload();
    },
    worker: {
      terminate() {
        engine.ended += 1;
      },
    },
  };
  return engine;
}

test("unload() stops a healthy engine, then ends its worker", async () => {
  const engine = stub(async () => {});
  await Loader.unload(engine, 1000);
  assert.deepEqual([engine.unloads, engine.ended], [1, 1]);
});

test("unload() gives up on an engine that never unloads or fails, and still ends its worker", async () => {
  const hung = stub(() => new Promise(() => {}));
  const started = performance.now();
  await Loader.unload(hung, 50);
  assert.ok(performance.now() - started < 1000, "the wait stops at the time limit");
  assert.deepEqual([hung.unloads, hung.ended], [1, 1]);
  const failing = stub(() => {
    throw new Error("Aborted()");
  });
  await Loader.unload(failing, 50);
  assert.equal(failing.ended, 1);
  // An engine on the page has no worker, and no engine is nothing to stop.
  await Loader.unload({unload: async () => {}}, 50);
  await Loader.unload(null);
});
test("retry() starts an engine again after the GPU was not found, and gives the last error when no try works", async () => {
  // After a lost GPU device the browser can find no adapter for a while, as gh-08 met.
  const waits = [];
  const sleep = async (ms) => {
    waits.push(ms);
  };
  const noGpu = new Error("Unable to find a compatible GPU.");
  let tries = 0;
  const engine = stub(async () => {});
  const started = await Loader.retry(async () => {
    tries += 1;
    if (tries < 3) {
      throw noGpu;
    }
    return engine;
  }, 3, 100, sleep);
  assert.equal(started, engine);
  assert.deepEqual([tries, waits], [3, [100, 200]]);
  waits.length = 0;
  await assert.rejects(Loader.retry(async () => {
    throw noGpu;
  }, 2, 100, sleep), noGpu);
  assert.deepEqual(waits, [100]);
});
