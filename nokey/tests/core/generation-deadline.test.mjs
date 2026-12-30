import assert from "node:assert/strict";
import test from "node:test";
import { GenerationDeadline } from "../../src/core/generation-deadline.js";
import { ask, call, make, menuSession, pieces, reply, request } from "./scripted-model.mjs";

function fakeTimers() {
  const jobs = new Set();
  return {jobs, setTimeout(fn) { jobs.add(fn); return fn; }, clearTimeout(fn) { jobs.delete(fn); },
    fire() { for (const fn of [...jobs]) fn(); }};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const result = raw => ({raw, usage: null, finishReason: "stop", seconds: 0.1});

test("a hung generation times out, cannot write late, and the next request completes", {timeout: 2000}, async () => {
  const timers = fakeTimers();
  let at = 0, resolveOld, count = 0, interrupted = 0, terminated = 0;
  const old = new Promise(resolve => { resolveOld = resolve; });
  let engine = {interruptGenerate() { interrupted++; }, worker: {terminate() { terminated++; }}};
  const fresh = {interruptGenerate() { throw new Error("must not stop new engine"); }};
  const made = make(menuSession(), {generate: () => ++count === 1 ? old : Promise.resolve(result(reply("Xin chào!")))}, {
    timers, now: () => at, engine: () => engine,
    abandoned: (active, reason) => { assert.equal(active, engine); assert.equal(reason, "timeout"); engine = fresh; },
  });
  const pending = ask(made, request({role: "user", content: "Thêm cơm chay"}));
  await tick(); at = 80000; timers.fire();
  const first = await pending;
  assert.equal(pieces(first).join(""), GenerationDeadline.timeoutText("Thêm cơm chay"));
  assert.doesNotMatch(JSON.stringify(first), /tool_calls/);
  assert.equal(made.responder.steps.at(-1).guard, "turn-timeout");
  assert.equal(interrupted, 1); assert.equal(terminated, 1);
  const second = await ask(made, request({role: "user", content: "Xin chào"}));
  assert.equal(pieces(second).join(""), "Xin chào!");
  resolveOld(result(call("website_add_to_cart", {id: "chay", quantity: 99})));
  await tick();
  assert.equal(made.responder.session.lastReply.reply, "Xin chào!");
  assert.doesNotMatch(JSON.stringify(made.responder.steps), /quantity.*99/);
  assert.equal(timers.jobs.size, 0);
});

test("abort releases a never-resolving generation without sending a reply", {timeout: 2000}, async () => {
  const controller = new AbortController(), timers = fakeTimers();
  let interrupted = 0, retired = 0;
  const made = make(menuSession(), {generate: () => new Promise(() => {})}, {
    timers, engine: () => ({interruptGenerate() { interrupted++; }}), abandoned: () => retired++,
  });
  const pending = ask(made, request({role: "user", content: "Xin chào"}), controller.signal);
  await tick(); controller.abort();
  assert.deepEqual(await pending, []);
  assert.equal(interrupted, 1); assert.equal(retired, 1);
  assert.equal(timers.jobs.size, 0);
});

test("already aborted requests never start inference", async () => {
  const controller = new AbortController(); controller.abort();
  let runs = 0;
  const made = make(menuSession(), {generate: async () => { runs++; return result(reply("late")); }});
  assert.deepEqual(await ask(made, request({role: "user", content: "Hi"}), controller.signal), []);
  assert.equal(runs, 0);
});

test("shutdown exceptions cannot prevent the deadline from settling", async () => {
  const timers = fakeTimers();
  const deadline = new GenerationDeadline({startedAt: 0, now: () => 0, timers, stop: () => { throw new Error("already terminated"); }});
  const pending = deadline.generate(() => new Promise(() => {}), {}, [], {}, () => {});
  await tick(); timers.fire();
  await assert.rejects(pending, /Generation stopped/);
  assert.equal(deadline.stopError, "already terminated"); deadline.dispose();
});


test("cancelling the response stream also releases a hung request", {timeout: 2000}, async () => {
  let interrupted = 0;
  const made = make(menuSession(), {generate: () => new Promise(() => {})}, {
    engine: () => ({interruptGenerate() { interrupted++; }}),
  });
  const {response, done} = await made.responder.respond(request({role: "user", content: "Xin chào"}));
  await tick();
  await response.body.cancel();
  await done;
  assert.equal(interrupted, 1);
  assert.equal(made.responder.session.lastReply, null);
});


test("an already-dead worker is still retired by the host", {timeout: 2000}, async () => {
  const timers = fakeTimers(); let retired = 0;
  const made = make(menuSession(), {generate: () => new Promise(() => {})}, {
    timers, engine: () => ({interruptGenerate() {}, worker: {terminate() { throw new Error("already dead"); }}}),
    abandoned: () => retired++,
  });
  const pending = ask(made, request({role: "user", content: "Xin chào"}));
  await tick(); timers.fire(); await pending;
  assert.equal(retired, 1);
});


test("a hung engine restart also releases the response at the deadline", {timeout: 2000}, async () => {
  const timers = fakeTimers();
  const made = make(menuSession(), {generate: async () => { throw new Error("GPU lost"); }}, {
    timers, restart: () => new Promise(() => {}),
  });
  const pending = ask(made, request({role: "user", content: "Xin chào"}));
  await tick(); timers.fire();
  assert.equal(pieces(await pending).join(""), GenerationDeadline.timeoutText("Xin chào"));
  assert.equal(made.responder.steps.at(-1).guard, "turn-timeout");
});


test("an operation finishing after the deadline is rejected even before its timer gets a turn", async () => {
  let at = 0;
  const deadline = new GenerationDeadline({startedAt: 0, now: () => at, timers: fakeTimers(), stop() {}});
  await assert.rejects(deadline.wait(async () => { at = 81000; return "too late"; }), /Generation stopped/);
  assert.equal(deadline.reason, "timeout"); deadline.dispose();
});
