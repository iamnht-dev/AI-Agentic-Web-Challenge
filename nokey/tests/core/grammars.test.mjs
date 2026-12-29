// Checks that a page's generations use a fixed small set of grammar texts (Grammars):
// WebLLM's grammar compiler keeps every grammar it compiled, and a few with site tools
// exhaust its WebAssembly memory. A scripted model takes the place of WebLLM.
// Run: npm test, or node --test nokey/tests/core/grammars.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Grammars } from "../../src/core/grammars.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { ask, call, lookup, make, menuSession, reply, request, scripted, TOOLS } from "./scripted-model.mjs";

const BASKET_TOOLS = [
  {type: "function", function: {name: "website_add_trip_to_basket", description: "Adds a trip.", parameters: {
    type: "object", properties: {tourId: {type: "string", enum: ["seal-rocks", "harbor-loop"]}, adults: {type: "integer"}}, required: ["tourId"],
  }}},
  {type: "function", function: {name: "website_reserve_basket", description: "Reserves it.", parameters: {type: "object", properties: {name: {type: "string"}}}}},
];

const added = (args) => [
  {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: JSON.stringify(args)}}]},
  {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
];

test("one site's tools give the responder a fixed small set of grammar texts, one of them with the site's tools", async () => {
  const session = menuSession();
  const schemas = [];
  const run = async (body, ...answers) => {
    const model = scripted(...answers);
    await ask(make(session, model), body);
    schemas.push(...model.runs.map((entry) => JSON.stringify(entry.schema)));
  };
  const visitor = {role: "user", content: "Cơm tấm chay giá bao nhiêu?"};
  const none = {list: "menu", filters: [{field: "category", op: "equals", value: "dessert"}], sortBy: "", order: "smallest first", limit: 0};
  const add = {id: "chay", quantity: 2};
  // A lookup, then a reply; a lookup that finds none, a reply naming a dish, then the
  // reply grammar; a call repeated twice; a wrong amount, its retry, then the fallback.
  await run(request(visitor), lookup({list: "menu", filters: [], sortBy: "price", order: "smallest first", limit: 1}), reply("Trà đá"));
  await run(request(visitor), lookup(none), reply("Cơm tấm chay"), reply("Không có món nào."));
  await run(request({role: "user", content: "Thêm 2 phần cơm chay"}, ...added(add)), call("website_add_to_cart", add), call("website_add_to_cart", add), reply("Đã thêm."));
  await run(request(visitor), reply("Cơm tấm chay giá 99.000 ₫."), reply("Cơm tấm chay giá 98.000 ₫."), reply("Tôi không xác nhận được."));
  // Another agent, with other tools: a call and a reply.
  const basket = {messages: [{role: "system", content: "You are the basket agent."}, {role: "user", content: "Add harbor-loop for 2 adults."}], tools: BASKET_TOOLS};
  await run(basket, call("website_add_trip_to_basket", {tourId: "harbor-loop", adults: 2}));
  const distinct = new Set(schemas);
  const {usual, afterFailure} = Grammars.texts(ToolPrompt.usableTools(TOOLS));
  assert.ok([...distinct].every((text) => usual.has(text)), "every grammar is one of Grammars.texts()");
  assert.equal(usual.size, 4);
  assert.equal(distinct.size, 4);
  assert.equal(afterFailure.size, 2);
  assert.equal([...distinct].filter((text) => text.includes("website_add_to_cart")).length, 1);
  assert.ok(![...distinct].some((text) => text.includes("website_add_trip_to_basket")), "another agent's tools compile no grammar of their own");
});

test("every agent but the one the visitor talks to gets the same grammar text, which can call any tool", () => {
  const one = JSON.stringify(Grammars.of("answer", ToolPrompt.usableTools(TOOLS), false));
  const two = JSON.stringify(Grammars.of("answer", ToolPrompt.usableTools(BASKET_TOOLS), false));
  assert.equal(one, two);
  assert.equal(one, JSON.stringify(ToolPrompt.agentSchema(Lookup.grammar())));
  const branch = ToolPrompt.agentSchema(null).anyOf[0];
  assert.deepEqual(branch.properties.next, {type: "string"});
  assert.deepEqual(branch.properties.tool_calls.items.properties.arguments, {type: "object", additionalProperties: true});
  assert.equal(ToolPrompt.agentSchema(null).anyOf.length, 2);
  assert.equal(JSON.stringify(Grammars.of("answer", ToolPrompt.usableTools(TOOLS), true)),
    JSON.stringify(ToolPrompt.answerSchema(ToolPrompt.usableTools(TOOLS), Lookup.grammar())));
});
