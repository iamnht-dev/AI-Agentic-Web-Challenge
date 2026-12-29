// Checks NoKey's tool prompt: the tools it offers, their argument schemas, the answer,
// reply and fallback grammars, and the instructions with nokey_lookup and their rules.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { MessageConverter } from "../../src/prompt/messages.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { TOOLS } from "./sample-tools.mjs";

/**
 * The reply-only answer grammar as NoKey wrote it before it had the lookup.
 */
const REPLY_BEFORE = "{\"type\":\"object\",\"properties\":{\"plan\":{\"type\":\"string\",\"maxLength\":120},\"next\":{\"const\":\"reply\"},"
  + "\"language\":{\"type\":\"string\",\"maxLength\":30},\"reply\":{\"type\":\"string\"}},\"required\":[\"plan\",\"next\",\"language\",\"reply\"],"
  + "\"additionalProperties\":false}";

/**
 * A grammar from before without the plan's and the language's maxLength, which task 12.2
 * removed: a bounded string made WebLLM compile the answer grammar ten times slower.
 *
 * :param text: The grammar's JSON text.
 * :return: The text without the two bounds.
 */
const unbounded = (text) => text.replaceAll(",\"maxLength\":120", "").replaceAll(",\"maxLength\":30", "");

/**
 * The answer grammar for TOOLS as NoKey wrote it before it had the lookup: the cart
 * tool's branch, then the reply.
 */
const ANSWER_BEFORE = "{\"anyOf\":[{\"type\":\"object\",\"properties\":{\"plan\":{\"type\":\"string\",\"maxLength\":120},"
  + "\"next\":{\"const\":\"website_add_to_cart\"},\"tool_calls\":{\"type\":\"array\",\"minItems\":1,\"maxItems\":8,\"items\":{\"type\":\"object\","
  + "\"properties\":{\"name\":{\"const\":\"website_add_to_cart\"},\"arguments\":{\"type\":\"object\",\"additionalProperties\":false,"
  + "\"required\":[\"id\",\"quantity\"],\"properties\":{\"id\":{\"type\":\"string\",\"enum\":[\"suon\",\"chay\"]},"
  + "\"quantity\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":50},\"person\":{\"type\":\"string\"}}}},\"required\":[\"name\",\"arguments\"],"
  + "\"additionalProperties\":false}}},\"required\":[\"plan\",\"next\",\"tool_calls\"],\"additionalProperties\":false},"
  + `${REPLY_BEFORE}]}`;

/**
 * A menu, as a site's state tool returns it.
 */
const MENU = [
  {id: "suon", name: "Cơm tấm sườn", price: "45.000 ₫", category: "rice", spicy: false},
  {id: "trung-op-la", name: "Trứng ốp la", price: "8.000 ₫", category: "side", spicy: false},
  {id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink", spicy: false},
];

/**
 * Every keyword of a schema that ToolPrompt.SCHEMA_KEYWORDS does not hold, at any depth,
 * each after the path of the schema that uses it, such as "|1.plan:maxLength".
 *
 * :param schema: The schema.
 * :param path: The schema's path so far.
 * :param found: The keywords found so far.
 * :return: The keywords found.
 */
function unsupported(schema, path = "", found = []) {
  for (const [key, value] of Object.entries(schema)) {
    if (!ToolPrompt.SCHEMA_KEYWORDS.has(key)) {
      found.push(`${path}:${key}`);
    }
    if (key === "properties") {
      Object.entries(value).forEach(([name, inner]) => unsupported(inner, `${path}.${name}`, found));
    } else if (key === "items") {
      unsupported(value, `${path}[]`, found);
    } else if (key === "anyOf") {
      value.forEach((inner, at) => unsupported(inner, `${path}|${at}`, found));
    }
  }
  return found;
}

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

test("the instructions describe nokey_lookup and give the scope and unsure rules, in fixed words", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.equal(ToolPrompt.SCOPE_RULE, "SCOPE: when the visitor asks for something that the site's instructions and tools do not cover, "
    + "do not make up an answer: say that you cannot help with that here, and say what you can help with on this site.");
  assert.equal(ToolPrompt.UNSURE_RULE, "UNSURE: when no tool result, no note from the page and no instruction answers the visitor's question, "
    + "and no tool can find the answer, say that you are not sure instead of guessing.");
  // The same words with the site's tools and with none.
  for (const text of [ToolPrompt.instructions(usable), ToolPrompt.instructions([])]) {
    assert.ok(text.includes(`LOOKUP. ${Lookup.DESCRIPTION} ${ToolPrompt.LOOKUP_USE}\n\nHOW TO ANSWER.`), text);
    assert.ok(text.includes(`\n${ToolPrompt.SCOPE_RULE}\n${ToolPrompt.UNSURE_RULE}\n`), text);
  }
  assert.match(ToolPrompt.LOOKUP_USE, /"next":"nokey_lookup","tool_calls":\[\{"name":"nokey_lookup","arguments":/);
});

test("the system prompt is the same before and after a tool result brings lists", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const start = [{role: "system", content: "S"}, {role: "user", content: "Which dish is the cheapest?"}];
  const before = MessageConverter.convert(start, usable);
  const after = MessageConverter.convert([
    ...start,
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_get_state", arguments: "{}"}}]},
    {role: "tool", tool_call_id: "c1", content: JSON.stringify({result: {menu: MENU}})},
  ], usable);
  assert.match(after[after.length - 1].content, /\nLists that nokey_lookup can filter and sort:\n- menu \(3 records\)/);
  assert.equal(before[0].content, `S\n\n${ToolPrompt.instructions(usable)}`);
  assert.equal(after[0].content, before[0].content);
});

test("with no lookup schema, the answer grammar is the one from before the lookup, byte for byte", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.equal(JSON.stringify(ToolPrompt.answerSchema(usable)), unbounded(ANSWER_BEFORE));
  assert.equal(JSON.stringify(ToolPrompt.answerSchema(usable, null)), unbounded(ANSWER_BEFORE));
  assert.equal(JSON.stringify(ToolPrompt.answerSchema([], null)), unbounded(REPLY_BEFORE));
  assert.doesNotMatch(JSON.stringify(ToolPrompt.answerSchema(usable, Lookup.grammar())), /maxLength/);
  // An index with no list gives no lookup schema; an anyOf with no branch is none too.
  assert.equal(JSON.stringify(ToolPrompt.answerSchema(usable, Lookup.schema(new DataIndex()))), unbounded(ANSWER_BEFORE));
  assert.equal(JSON.stringify(ToolPrompt.answerSchema(usable, {anyOf: []})), unbounded(ANSWER_BEFORE));
});

test("a lookup schema adds one nokey_lookup branch, called like a site tool, once", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const index = new DataIndex();
  index.add("website_get_state", {menu: MENU});
  const lookup = Lookup.schema(index);
  const before = ToolPrompt.answerSchema(usable);
  const schema = ToolPrompt.answerSchema(usable, lookup);
  assert.deepEqual(schema.anyOf.map((branch) => branch.properties.next), [{const: "website_add_to_cart"}, {const: "nokey_lookup"}, {const: "reply"}]);
  assert.deepEqual([schema.anyOf[0], schema.anyOf[2]], before.anyOf);
  const branch = schema.anyOf[1];
  assert.deepEqual(branch.required, ["plan", "next", "tool_calls"]);
  assert.equal(branch.additionalProperties, false);
  assert.deepEqual([branch.properties.tool_calls.minItems, branch.properties.tool_calls.maxItems], [1, 1]);
  assert.deepEqual(branch.properties.tool_calls.items.properties.name, {const: "nokey_lookup"});
  assert.deepEqual(branch.properties.tool_calls.items.properties.arguments, lookup);
  // With no site tools, the answer looks up or replies.
  assert.deepEqual(ToolPrompt.answerSchema([], lookup).anyOf.map((item) => item.properties.next.const), ["nokey_lookup", "reply"]);
  // Every keyword is one the grammar engine supports, apart from the plan's and the
  // language's maxLength, which the grammar had before the lookup.
  for (const grammar of [schema, ToolPrompt.replySchema(), ToolPrompt.fallbackSchema()]) {
    const found = unsupported(grammar);
    assert.ok(found.every((entry) => /\.(?:plan|language):maxLength$/.test(entry)), found.join(", "));
  }
});

test("the reply grammar is the reply branch, and the fallback grammar fixes the plan", () => {
  assert.equal(JSON.stringify(ToolPrompt.replySchema()), unbounded(REPLY_BEFORE));
  const fallback = ToolPrompt.fallbackSchema();
  assert.deepEqual(fallback.properties.plan, {const: ToolPrompt.FALLBACK_PLAN});
  // Apart from its plan, the fallback is a reply that names its language.
  assert.deepEqual({...fallback, properties: {...fallback.properties, plan: ToolPrompt.PLAN}}, ToolPrompt.replySchema());
  assert.equal(ToolPrompt.FALLBACK_PLAN, "say that I could not confirm the answer and that the page shows the details, with no amounts");
});
