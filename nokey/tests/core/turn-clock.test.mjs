// Checks NoKey's own time budget for a visitor's message (TurnClock): the Runtime gives
// each message 90 s and then shows its own English warning, so a guard asks the model
// again only while a generation fits, and a request that starts late replies at once.
// A scripted model takes the place of WebLLM, and an injected clock the browser's.
// Run: npm test, or node --test nokey/tests/core/turn-clock.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { GenerationDeadline } from "../../src/core/generation-deadline.js";
import { Guards } from "../../src/core/guards.js";
import { TurnClock } from "../../src/core/turn-clock.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { ask, call, make, menuSession, pieces, reply, request, scripted } from "./scripted-model.mjs";

/**
 * A clock that a scripted model moves on by `step` milliseconds per generation.
 */
function timed(model, step) {
  const clock = {at: 0};
  const generate = async (...args) => {
    clock.at += step;
    return model.generate(...args);
  };
  return {clock, model: {generate, runs: model.runs}, now: () => clock.at};
}

test("TurnClock counts the generations that fit before its budget ends", () => {
  let at = 0;
  const clock = new TurnClock(0, () => at);
  assert.equal(clock.fits(), Math.floor(TurnClock.BUDGET_MS / TurnClock.GENERATION_MS));
  assert.equal(clock.late(), false);
  at = TurnClock.BUDGET_MS - 2 * TurnClock.GENERATION_MS;
  assert.equal([clock.fits(), clock.late()].join(), "2,false");
  at += 1;
  assert.equal([clock.fits(), clock.late()].join(), "1,true");
  at = TurnClock.BUDGET_MS + 5000;
  assert.equal(clock.fits(), 0);
  assert.equal(new TurnClock(null).fits(), Infinity);
  assert.ok(TurnClock.BUDGET_MS < TurnClock.LIMIT_MS);
});

test("a reply that only repeats the question gets another try early in the turn, and is sent as it is late in it", async () => {
  const question = "Quán mở cửa lúc mấy giờ?";
  const early = timed(scripted(reply(question), reply("Quán mở cửa lúc 10:00.")), 1000);
  const sent = pieces(await ask(make(menuSession(), early.model, {now: early.now}), request({role: "user", content: question}))).join("");
  assert.equal(sent, "Quán mở cửa lúc 10:00.");
  assert.equal(early.model.runs.length, 2);
  // The first generation took 70 s: no other fits before the budget ends.
  const late = timed(scripted(reply(question), reply("never asked")), 70000);
  const made = make(menuSession(), late.model, {now: late.now});
  assert.equal(pieces(await ask(made, request({role: "user", content: question}))).join(""), question);
  assert.equal(late.model.runs.length, 1);
});

test("a request that comes late in its turn replies at once, under the reply grammar", async () => {
  const add = {id: "chay", quantity: 2};
  const visitor = {role: "user", content: "Thêm 2 phần cơm chay"};
  const playing = timed(scripted(call("website_add_to_cart", add), reply("Đã thêm 2 phần Cơm tấm chay.")), 0);
  const session = menuSession();
  const made = make(session, playing.model, {now: playing.now});
  await ask(made, request(visitor));
  assert.equal(session.turnStartedAt, 0);
  // The tool's result comes 60 s after the visitor's message: the turn keeps its start.
  playing.clock.at = 60000;
  const after = request(visitor,
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: JSON.stringify(add)}}]},
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"});
  assert.equal(pieces(await ask(made, after)).join(""), "Đã thêm 2 phần Cơm tấm chay.");
  assert.equal(session.turnStartedAt, 0);
  assert.notEqual(JSON.stringify(playing.model.runs[0].schema), JSON.stringify(ToolPrompt.replySchema()));
  assert.equal(JSON.stringify(playing.model.runs[1].schema), JSON.stringify(ToolPrompt.replySchema()));
  // The visitor's next message starts a new turn.
  playing.clock.at = 200000;
  session.startTurn(request(visitor, {role: "assistant", content: "Đã thêm."}, {role: "user", content: "Cảm ơn"}), playing.clock.at);
  assert.equal(session.turnStartedAt, 200000);
});

test("a fallback that itself exceeds the turn budget is replaced by a timeout reply", async () => {
  const visitor = {role: "user", content: "Cơm tấm chay giá bao nhiêu?"};
  const late = timed(scripted(reply("Cơm tấm chay giá 99.000 ₫."), reply("Tôi không xác nhận được câu trả lời này.")), 62000);
  const made = make(menuSession(), late.model, {now: late.now});
  assert.equal(pieces(await ask(made, request(visitor))).join(""), GenerationDeadline.timeoutText(visitor.content));
  assert.equal(late.model.runs.length, 2);
  assert.equal(JSON.stringify(late.model.runs[1].schema), JSON.stringify(ToolPrompt.fallbackSchema()));
  assert.equal(late.model.runs[1].messages.at(-1).content, Guards.note(Guards.FALLBACK_NOTE, visitor.content));
  assert.deepEqual(made.responder.steps.map((step) => step.guard), ["fallback", null, "turn-timeout"]);
});
