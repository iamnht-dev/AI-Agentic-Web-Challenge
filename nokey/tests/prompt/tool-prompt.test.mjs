// Checks NoKey's tool prompt: the tools it offers, their argument schemas, the answer
// schema and the instructions.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { TOOLS } from "./sample-tools.mjs";

test("the chat-widget tool is left out for small models", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.deepEqual(usable.map((fn) => fn.name), ["website_add_to_cart"]);
});

test("argument schemas keep only keywords the grammar engine supports", () => {
  const clean = ToolPrompt.cleanSchema(TOOLS[0].function.parameters);
  assert.equal(clean.properties.person.maxLength, undefined);
  assert.equal(clean.properties.person.format, undefined);
  assert.deepEqual(clean.properties.id.enum, ["suon", "chay"]);
  assert.equal(clean.properties.id.description, undefined);
  assert.equal(clean.properties.quantity.maximum, 50);
  assert.deepEqual(clean.required, ["id", "quantity"]);
});

test("the answer schema allows a reply or calls to the listed tools only", () => {
  const schema = ToolPrompt.answerSchema(ToolPrompt.usableTools(TOOLS));
  // One branch per tool, then the reply.
  assert.equal(schema.anyOf.length, 2);
  const branch = schema.anyOf[0];
  assert.deepEqual(branch.properties.next, {const: "website_add_to_cart"});
  assert.equal(branch.properties.tool_calls.maxItems, ToolPrompt.MAX_CALLS);
  assert.deepEqual(branch.properties.tool_calls.items.properties.name, {const: "website_add_to_cart"});
  assert.deepEqual(schema.anyOf[1].required, ["plan", "next", "language", "reply"]);
  // With no tools, only a reply is possible.
  assert.deepEqual(ToolPrompt.answerSchema([]).required, ["plan", "next", "language", "reply"]);
});

test("the prompt asks for the visitor's language, short replies, one item per line and no emoji", () => {
  const text = ToolPrompt.instructions(ToolPrompt.usableTools(TOOLS));
  assert.match(text, /LANGUAGE: write every reply in the language of the visitor's latest message/);
  assert.match(text, /FORMAT: keep each reply short/);
  assert.match(text, /put each on its own line as a Markdown list item that starts with "- "/);
  assert.match(text, /Do not use emoji/);
});

test("an example can show a tool's result and the reply after it", () => {
  const tools = ToolPrompt.usableTools(TOOLS);
  const text = ToolPrompt.instructions(tools, [{
    visitor: "One sườn for An",
    answer: {plan: "add it", next: "website_add_to_cart", tool_calls: [{name: "website_add_to_cart", arguments: {id: "suon", quantity: 1, person: "An"}}]},
    result: "status: succeeded\nresult:\n  ok: true\n  placed: false",
    reply: {plan: "say what was added", next: "reply", language: "English", reply: "Added to your order:\n- An: 1 × Cơm tấm sườn"},
  }]);
  assert.match(text, /Visitor: One sườn for An\nAnswer: \{"plan":"add it","next":"website_add_to_cart"/);
  assert.match(text, /\nResult of website_add_to_cart:\nstatus: succeeded\nresult:\n  ok: true\n  placed: false\nAnswer: \{"plan":"say what was added","next":"reply"/);
  // A result with no reply after it is left out.
  const half = ToolPrompt.instructions(tools, [{visitor: "x", answer: {plan: "p", next: "website_add_to_cart", tool_calls: []}, result: "r"}]);
  assert.doesNotMatch(half, /Result of/);
});

test("an enum the description already names is left out of the prompt", () => {
  const described = ToolPrompt.describeSchema({type: "string", enum: ["suon", "chay"], description: "Menu id: suon = pork; chay = vegetarian."});
  assert.equal(described.enum, undefined);
  assert.equal(ToolPrompt.describeSchema({type: "string", enum: ["a", "b"], description: "A letter."}).enum.length, 2);
});

test("the site's examples go in the prompt only when their tools are offered", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const examples = [
    {visitor: "Add a plate for An", answer: {plan: "add", next: "website_add_to_cart", tool_calls: []}},
    {visitor: "Book a room", answer: {plan: "book", next: "website_book_room", tool_calls: []}},
    {visitor: "Hours?", note: "the order is empty", answer: {plan: "answer", next: "reply", language: "English", reply: "6 to 21"}},
  ];
  const text = ToolPrompt.instructions(usable, examples);
  assert.match(text, /EXAMPLES of good answers/);
  assert.match(text, /Visitor: Add a plate for An/);
  assert.match(text, /\[From the page, not from the visitor: the order is empty\]/);
  assert.doesNotMatch(text, /Book a room/);
  assert.doesNotMatch(ToolPrompt.instructions(usable), /EXAMPLES/);
});
