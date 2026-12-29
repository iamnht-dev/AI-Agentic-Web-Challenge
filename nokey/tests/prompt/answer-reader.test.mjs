// Checks how NoKey reads the model's JSON answers: tool calls, lookups, replies, cut-off
// replies, emoji, and what a partly written answer says so far.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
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

test("a reply's escapes are read after an empty thinking block", () => {
  const raw = "<think>\n</think>\n{\"reply\": \"Xin ch\\u00e0o! \\\"Cô Ba\\\"\\nmenu\"}";
  assert.deepEqual(AnswerReader.read(raw, []), {kind: "reply", text: "Xin chào! \"Cô Ba\"\nmenu"});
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

test("a reply after a plan is read once it is written, and its text is not read before", () => {
  const raw = "{\"plan\": \"answer from the menu, \\\"reply\\\" lists\", \"next\": \"reply\", \"language\": \"Vietnamese\", \"reply\": \"Có 4 món chay.\"}";
  // While the model writes, only the plan and the next step are read.
  assert.deepEqual(AnswerReader.progressOf(raw.slice(0, raw.length - 6)), {plan: "answer from the menu, \"reply\" lists", next: "reply"});
  assert.deepEqual(AnswerReader.read(raw, []), {kind: "reply", text: "Có 4 món chay."});
  assert.deepEqual(AnswerReader.read("{\"plan\":\"x\",\"reply\":\"Cut of", []), {kind: "reply", text: "Cut of…"});
});

test("an answer that calls nokey_lookup reads as a lookup with its arguments, never as a site call", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const args = {list: "menu", filters: [{field: "category", op: "notEquals", value: "drink"}], sortBy: "price", order: "smallest first", limit: 1};
  const raw = JSON.stringify({plan: "cheapest dish that is not a drink", next: "nokey_lookup", tool_calls: [{name: "nokey_lookup", arguments: args}]});
  assert.deepEqual(AnswerReader.read(`<think>\n</think>\n${raw}`, usable), {kind: "lookup", arguments: args});
  // NoKey runs the lookup itself, so it is a lookup whatever tools the request offers.
  assert.deepEqual(AnswerReader.read(raw, []), {kind: "lookup", arguments: args});
  assert.equal(AnswerReader.read(raw, [...usable, {name: "nokey_lookup"}]).kind, "lookup");
  // While the model writes it, its next step names the lookup.
  assert.deepEqual(AnswerReader.progressOf(raw.slice(0, raw.indexOf("tool_calls"))), {plan: "cheapest dish that is not a drink", next: "nokey_lookup"});
  // Its arguments are a call that Lookup.run() takes.
  const index = new DataIndex();
  index.add("website_get_state", {menu: [
    {id: "suon", name: "Cơm tấm sườn", price: "45.000 ₫", category: "rice"},
    {id: "trung-op-la", name: "Trứng ốp la", price: "8.000 ₫", category: "side"},
    {id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink"},
  ]});
  assert.deepEqual(Lookup.run(index, AnswerReader.read(raw, usable).arguments).names, ["Trứng ốp la"]);
});
