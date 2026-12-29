// Checks what the responder sends while and after it answers (Requirements 3.5, 4.8,
// 6.1, 6.2 and 6.3, and design.md's error handling): progress events that name the
// lookup and the check and carry no reply text, the checked reply in pieces only after
// the check, calls of the site's tools, an engine's failure, and a new chat that stops
// a turn. A scripted model takes the place of WebLLM (scripted-model.mjs).
// Run: npm test, or node --test nokey/tests/core/responder-output.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Guards } from "../../src/core/guards.js";
import { Session } from "../../src/core/session.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { EventStream } from "../../src/protocol/event-stream.js";
import { ask, call, finishOf, lookup, make, menuSession, offersLookup, pieces, reply, request, scripted } from "./scripted-model.mjs";

test("progress events name the lookup and the check, carry no reply text, and the reply's pieces come after the check", async () => {
  const mild = {list: "menu", filters: [{field: "spicy", op: "equals", value: "false"}], sortBy: "", order: "smallest first", limit: 0};
  const text = "Các món không cay:\n- Cơm tấm sườn\n- Cơm tấm chay\n- Trứng ốp la\n- Trà đá";
  const made = make(menuSession(), scripted(lookup(mild), reply(text)));
  const chunks = await ask(made, request({role: "user", content: "Món nào không cay?"}));
  const progress = made.log.filter((entry) => entry.progress).map((entry) => entry.progress);
  const phases = progress.map((detail) => detail.phase).filter((phase, at, all) => phase !== all[at - 1]);
  assert.deepEqual(phases, ["reading", "planning", "tool", "reading", "planning", "writing", "checking", "done"]);
  assert.deepEqual(progress.filter((detail) => detail.phase === "tool"), [{phase: "tool", plan: "look it up", tool: Lookup.NAME}]);
  assert.deepEqual(progress.filter((detail) => detail.phase === "reading").map((detail) => detail.afterTool), [false, true]);
  assert.ok(progress.every((detail) => !("text" in detail)), "no progress event carries reply text");
  // Every piece arrives after the check, and the pieces join back to the reply.
  const checking = made.log.findIndex((entry) => entry.progress?.phase === "checking");
  const first = made.log.findIndex((entry) => typeof entry.event?.choices?.[0]?.delta?.content === "string");
  assert.ok(checking >= 0 && first > checking, "the first piece comes after the check");
  const sent = pieces(chunks);
  assert.deepEqual(sent, EventStream.pieces(text, EventStream.PIECE));
  assert.equal(sent.join(""), text);
  assert.equal(finishOf(chunks), "stop");
  // About 400 characters a second: a pause after each piece but the last.
  assert.ok(sent.length > 1);
  assert.deepEqual(made.pauses, sent.slice(0, -1).map((piece) => EventStream.pauseAfter(piece)));
  // A hidden page gets the same pieces with no pause.
  const hidden = make(menuSession(), scripted(lookup(mild), reply(text)), {hidden: () => true});
  assert.deepEqual(pieces(await ask(hidden, request({role: "user", content: "Món nào không cay?"}))), sent);
  assert.deepEqual(hidden.pauses, []);
});

test("calls of the site's tools go to the Runtime, and calls that repeat earlier ones get their earlier results", async () => {
  const add = {id: "chay", quantity: 2};
  const made = make(menuSession(), scripted(call("website_add_to_cart", add)));
  const chunks = await ask(made, request({role: "user", content: "Thêm 2 phần cơm chay"}));
  const calls = chunks.flatMap((chunk) => chunk.choices?.[0]?.delta?.tool_calls ?? []);
  assert.deepEqual(calls.map((item) => [item.function.name, JSON.parse(item.function.arguments)]), [["website_add_to_cart", add]]);
  assert.equal(finishOf(chunks), "tool_calls");
  assert.deepEqual(pieces(chunks), []);
  // The model's raw answer waits under the call's id for the next request.
  assert.equal(made.responder.session.memory.get(`call:${calls[0].id}`), call("website_add_to_cart", add));
  // The same call again, after its result, does not go to the Runtime: the model reads
  // the earlier result under the reply grammar, so it replies from it (task 12.3).
  const turn = request(
    {role: "user", content: "Thêm 2 phần cơm chay"},
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: JSON.stringify(add)}}]},
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
  );
  const model = scripted(call("website_add_to_cart", add), reply("Đã thêm 2 phần Cơm tấm chay."));
  const again = make(menuSession(), model);
  const after = await ask(again, turn);
  assert.equal(model.runs.length, 2);
  const result = model.runs[1].messages.at(-1).content;
  assert.equal(result, Guards.repeatedResult([{name: "website_add_to_cart", arguments: add}], turn.messages, "Thêm 2 phần cơm chay"));
  assert.match(result, /^Result of website_add_to_cart:\nThe same as its result above: [^\n]+\nok: true\n\n\(Report only what the results say happened\./);
  assert.equal(JSON.stringify(model.runs[1].schema), JSON.stringify(ToolPrompt.replySchema()));
  assert.ok(offersLookup(model.runs[0].schema), "the first answer may look up");
  assert.equal(pieces(after).join(""), "Đã thêm 2 phần Cơm tấm chay.");
  assert.deepEqual(again.responder.steps.map((step) => step.guard), ["repeated-call", null]);
  assert.equal(again.responder.stats.repeats, 1);
  // A call answer after that, which only an answer outside the grammar can be, gets the
  // note under the reply grammar, so the model does not loop; a long earlier result is
  // not given again.
  const long = JSON.stringify({ok: true, text: "x".repeat(Guards.REPEAT_RESULT_CHARS)});
  turn.messages[3] = {role: "tool", tool_call_id: "c1", content: long};
  const loop = scripted(call("website_add_to_cart", add), call("website_add_to_cart", add), reply("Đã thêm."));
  const twice = make(menuSession(), loop);
  assert.equal(pieces(await ask(twice, turn)).join(""), "Đã thêm.");
  assert.doesNotMatch(loop.runs[1].messages.at(-1).content, /xxxx/);
  assert.equal(loop.runs[2].messages.at(-1).content, Guards.note(Guards.REPEATED_CALL_NOTE, "Thêm 2 phần cơm chay"));
  assert.equal(JSON.stringify(loop.runs[2].schema), JSON.stringify(ToolPrompt.replySchema()));
  assert.deepEqual(twice.responder.steps.map((step) => step.guard), ["repeated-call", "repeated-call-reply", null]);
});

test("an engine failure says what failed and clears the cache plan, and a failed lookup grammar is left out", async () => {
  // The answer grammar offers the lookup on every page, so the first failure turns it
  // off, and the second, without it, is the engine's.
  const lost = new Error("GPU device lost");
  const made = make(new Session(), scripted(lost, lost));
  const chunks = await ask(made, request({role: "user", content: "Xin chào"}));
  assert.equal(pieces(chunks).join(""), "The on-device model failed: GPU device lost");
  assert.equal(finishOf(chunks), "stop");
  assert.deepEqual(made.failures, ["GPU device lost"]);
  assert.deepEqual(made.responder.session.transcript, []);
  assert.deepEqual(made.responder.steps.map((step) => [step.kind, step.guard, step.error]), [
    ["error", "lookup-grammar", "GPU device lost"],
    ["error", null, "GPU device lost"],
  ]);
  // With lists in the index, the first grammar offers the lookup. When it fails, as a
  // grammar that does not compile would, the request goes on without it.
  const model = scripted(new Error("Invalid JSON schema"), reply("Xin chào!"));
  const looked = make(menuSession(), model);
  assert.equal(pieces(await ask(looked, request({role: "user", content: "Xin chào"}))).join(""), "Xin chào!");
  assert.deepEqual(model.runs.map((run) => offersLookup(run.schema)), [true, false]);
  assert.deepEqual(looked.responder.steps.map((step) => [step.kind, step.guard, step.error ?? null]), [
    ["error", "lookup-grammar", "Invalid JSON schema"],
    ["reply", null, null],
  ]);
  assert.deepEqual(looked.failures, []);
});

test("an engine that failed is replaced before anything runs on it again, in the same request and for the next", async () => {
  // A stub engine per start. One whose WebAssembly aborted fails or hangs on every later
  // call, so after a failure no generation may run on it.
  const restarts = [];
  const fresh = () => {
    let current = {name: "engine 1", interruptGenerate() {}};
    return {
      engine: () => current,
      restart: async () => {
        restarts.push(current.name);
        current = {name: `engine ${restarts.length + 1}`, interruptGenerate() {}};
        return current;
      },
    };
  };
  const on = (model, ran) => ({generate: (engine, ...rest) => {
    ran.push(engine.name);
    return model.generate(engine, ...rest);
  }});
  const aborted = "GrammarMatcherInitError: Failed to initialize the grammar matcher: Aborted().";
  // The engine fails, as one whose GPU device was lost: the same generation runs again
  // on a new engine, with the same grammar, and the visitor gets its reply.
  const ran = [];
  const deleted = "BindingError: Cannot pass deleted object as a pointer of type GrammarMatcher";
  const model = scripted(new Error(deleted), reply("Xin chào!"));
  const looked = make(menuSession(), on(model, ran), fresh());
  assert.equal(pieces(await ask(looked, request({role: "user", content: "Xin chào"}))).join(""), "Xin chào!");
  assert.deepEqual(ran, ["engine 1", "engine 2"]);
  assert.deepEqual(model.runs.map((run) => offersLookup(run.schema)), [true, true]);
  assert.equal(JSON.stringify(model.runs[1].schema), JSON.stringify(model.runs[0].schema));
  assert.deepEqual(looked.responder.steps.map((step) => [step.kind, step.guard, step.restarted ?? false]), [["error", "engine-restart", true], ["reply", null, false]]);
  assert.deepEqual(looked.failures, []);
  // The lookup grammar fails on the new engine too: the request goes on without it, on
  // a third engine.
  restarts.length = 0;
  const third = [];
  const twice = make(menuSession(), on(scripted(new Error(aborted), new Error(aborted), reply("Chào bạn!")), third), fresh());
  assert.equal(pieces(await ask(twice, request({role: "user", content: "Xin chào"}))).join(""), "Chào bạn!");
  assert.deepEqual(twice.responder.steps.map((step) => step.guard), ["engine-restart", "lookup-grammar", null]);
  assert.deepEqual([third, restarts], [["engine 1", "engine 2", "engine 3"], ["engine 1", "engine 2"]]);
  // A third failure is the visitor's to read, and the next request runs on the newest engine.
  restarts.length = 0;
  const after = [];
  const failing = make(menuSession(), on(scripted(new Error("Aborted()"), new Error("Aborted()"), new Error("Aborted()"), reply("Dạ.")), after), fresh());
  assert.equal(pieces(await ask(failing, request({role: "user", content: "Xin chào"}))).join(""), "The on-device model failed: Aborted()");
  assert.equal(pieces(await ask(failing, request({role: "user", content: "Bạn là ai?"}))).join(""), "Dạ.");
  assert.deepEqual(after, ["engine 1", "engine 2", "engine 3", "engine 4"]);
  assert.deepEqual(restarts, ["engine 1", "engine 2", "engine 3"]);
  // When no engine can start, the failure is sent, and nothing runs on the failed one.
  const none = [];
  const broken = make(menuSession(), on(scripted(new Error(aborted), reply("Xin chào!")), none), {
    engine: () => ({name: "engine 1", interruptGenerate() {}}),
    restart: async () => {
      throw new Error("GPU out of memory");
    },
  });
  assert.equal(pieces(await ask(broken, request({role: "user", content: "Xin chào"}))).join(""), `The on-device model failed: ${aborted}`);
  assert.deepEqual(none, ["engine 1"]);
  assert.equal(broken.responder.steps[0].restartError, "GPU out of memory");
});

test("a new chat during a turn stops the generation and sends nothing more", async () => {
  const controller = new AbortController();
  let interrupted = 0;
  const model = {
    generate: async () => {
      // The visitor starts a new chat while the model writes.
      controller.abort();
      return {raw: reply("Xin chào!"), usage: null, finishReason: "abort", seconds: 0.1};
    },
  };
  const made = make(menuSession(), model, {engine: () => ({interruptGenerate: () => {
    interrupted += 1;
  }})});
  const chunks = await ask(made, request({role: "user", content: "Xin chào"}), controller.signal);
  assert.equal(interrupted, 1);
  assert.deepEqual(chunks, []);
  assert.equal(made.responder.session.lastReply, null);
  assert.equal(made.log.at(-1).progress?.phase, "done");
});
