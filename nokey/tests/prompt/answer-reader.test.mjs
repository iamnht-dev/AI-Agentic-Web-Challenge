// Checks how NoKey reads the model's JSON answers: tool calls, replies, cut-off
// replies, emoji, and what a partly written answer says so far.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { AnswerReader } from "../../src/prompt/answer-reader.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { AnswerMemory } from "../../src/protocol/answer-memory.js";
import { TOOLS } from "./sample-tools.mjs";

test("answers become tool calls or a reply", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.deepEqual(AnswerReader.read("<think>\n</think>\n{\"tool_calls\":[{\"name\":\"website_add_to_cart\",\"arguments\":{\"id\":\"suon\",\"quantity\":2}}]}", usable), {
    kind: "calls",
    calls: [{name: "website_add_to_cart", arguments: {id: "suon", quantity: 2}}],
  });
  assert.deepEqual(AnswerReader.read("{\"reply\":\"Xin chào!\"}", usable), {kind: "reply", text: "Xin chào!"});
  // A call to a tool that was not offered is dropped, and so is a broken answer's JSON.
  assert.deepEqual(AnswerReader.read("{\"tool_calls\":[{\"name\":\"delete_everything\",\"arguments\":{}}]}", usable).kind, "reply");
  assert.deepEqual(AnswerReader.read("not json", usable), {kind: "reply", text: "not json"});
});

test("a reply cut off before its JSON closes still reads as text", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.deepEqual(AnswerReader.read("{\"reply\":\"| Dish | Spicy |\\n| Cơm tấm sườn | No", usable),
    {kind: "reply", text: "| Dish | Spicy |\n| Cơm tấm sườn | No…"});
  assert.deepEqual(AnswerReader.read("{\"reply\":\"Half an escape \\u00", usable), {kind: "reply", text: "Half an escape …"});
});

test("reply text is read while the model is still writing", async () => {
  const { ReplyStream } = await import("../../src/prompt/answer-reader.js");
  const reader = new ReplyStream();
  const raw = "<think>\n</think>\n{\"reply\": \"Xin ch\\u00e0o! \\\"Cô Ba\\\"\\nmenu\"}";
  let out = "";
  for (let end = 1; end <= raw.length; end += 1) {
    out += reader.feed(raw.slice(0, end));
  }
  assert.equal(out, "Xin chào! \"Cô Ba\"\nmenu");
  assert.equal(reader.mode, "done");
  const calls = new ReplyStream();
  assert.equal(calls.feed("{\"tool_calls\": [{\"name\""), "");
  assert.equal(calls.mode, "calls");
});

test("replies lose their emoji, and the reply sent back still finds the model's answer", () => {
  assert.equal(AnswerReader.withoutEmoji("Không cay: 🇻\n- Cơm tấm sườn 🍽️\n- 1 × Trà đá: 6.000 ₫ 👍🏽"), "Không cay:\n- Cơm tấm sườn\n- 1 × Trà đá: 6.000 ₫ ");
  assert.equal(AnswerReader.withoutEmoji("2 people, 10:30, #3"), "2 people, 10:30, #3");
  // The runtime sends back what the visitor saw: pieces without emoji, put together.
  const pieces = ["The order is: ", "🇻 Vietnam", " time 14:05"].map((piece) => AnswerReader.withoutEmoji(piece)).join("");
  assert.equal(AnswerMemory.replyKey(pieces), AnswerMemory.replyKey("The order is: 🇻 Vietnam time 14:05"));
});

test("a partly written answer tells its plan, then its next step once written in full", () => {
  assert.deepEqual(AnswerReader.progressOf(""), {plan: "", next: null});
  assert.deepEqual(AnswerReader.progressOf('{"plan":"add the dishes to the ord'), {plan: "add the dishes to the ord", next: null});
  assert.deepEqual(AnswerReader.progressOf('{"plan":"say \\"hi\\"\\u00'), {plan: "say \"hi\"", next: null});
  assert.deepEqual(AnswerReader.progressOf('{"plan":"add them","next":"website_add_to_c'), {plan: "add them", next: null});
  assert.deepEqual(AnswerReader.progressOf('{"plan":"add them","next":"website_add_to_cart","tool_calls":[{"name":"web'), {plan: "add them", next: "website_add_to_cart"});
  assert.deepEqual(AnswerReader.progressOf('{"plan":"answer","next":"reply","language":"French","reply":"Bonj'), {plan: "answer", next: "reply"});
  // A "plan" inside a reply is not the answer's plan.
  assert.deepEqual(AnswerReader.progressOf('{"next":"reply","reply":"{\\"plan\\":\\"x\\"}"}'), {plan: "", next: "reply"});
});

test("a reply after a plan is read while it is written", async () => {
  const { ReplyStream } = await import("../../src/prompt/answer-reader.js");
  const reader = new ReplyStream();
  const raw = "{\"plan\": \"answer from the menu, \\\"reply\\\" lists\", \"next\": \"reply\", \"language\": \"Vietnamese\", \"reply\": \"Có 4 món chay.\"}";
  let out = "";
  for (let end = 1; end <= raw.length; end += 1) {
    out += reader.feed(raw.slice(0, end));
  }
  assert.equal(out, "Có 4 món chay.");
  assert.deepEqual(AnswerReader.read(raw, []), {kind: "reply", text: "Có 4 món chay."});
  assert.deepEqual(AnswerReader.read("{\"plan\":\"x\",\"reply\":\"Cut of", []), {kind: "reply", text: "Cut of…"});
});
