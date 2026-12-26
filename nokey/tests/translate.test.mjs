// Checks NoKey's translation between the OpenAI format and the model's JSON answers.
// Run: node --test "nokey/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { AnswerMemory, EventStream, ToolPrompt } from "../translate.js";

const TOOLS = [
  {
    type: "function",
    function: {
      name: "website_add_to_cart",
      description: "Adds a quantity of one item to the order.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id", "quantity"],
        properties: {
          id: {type: "string", enum: ["suon", "chay"], description: "Menu id."},
          quantity: {type: "integer", minimum: 1, maximum: 50},
          person: {type: "string", maxLength: 30, format: "x-name"},
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "render_cruse",
      description: "Chat widgets.",
      parameters: {type: "object"},
    },
  },
];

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

test("messages become plain roles the chat template accepts", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const messages = ToolPrompt.messages([
    {role: "system", content: "You are the assistant."},
    {role: "user", content: "Add a plate for Lan."},
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: "{\"id\":\"chay\",\"quantity\":1,\"person\":\"Lan\"}"}},
      ],
    },
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
    {role: "tool", tool_call_id: "c2", content: "x".repeat(ToolPrompt.MAX_RESULT_CHARS + 50)},
  ], usable);
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.match(messages[0].content, /^You are the assistant\.\n\nTOOLS\./);
  assert.match(messages[0].content, /website_add_to_cart/);
  assert.doesNotMatch(messages[0].content, /render_cruse/);
  assert.deepEqual(JSON.parse(messages[2].content), {
    plan: "use a tool",
    next: "website_add_to_cart",
    tool_calls: [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1, person: "Lan"}}],
  });
  // Two tool results in a row merge into one user message, compacted, and a long one is
  // cut. A reminder of the visitor's language follows the last result.
  assert.match(messages[3].content, /^Result of website_add_to_cart:\nok: true\n/);
  assert.match(messages[3].content, /\[cut: 50 more characters\]\n\n\(If these results answer the visitor, reply now, in English\.\)$/);
  // Each visitor message carries a reminder of its language too.
  assert.equal(messages[1].content, "Add a plate for Lan.\n\n(Language of this message: English.)");
});

test("answers become tool calls or a reply", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.deepEqual(ToolPrompt.readAnswer("<think>\n</think>\n{\"tool_calls\":[{\"name\":\"website_add_to_cart\",\"arguments\":{\"id\":\"suon\",\"quantity\":2}}]}", usable), {
    kind: "calls",
    calls: [{name: "website_add_to_cart", arguments: {id: "suon", quantity: 2}}],
  });
  assert.deepEqual(ToolPrompt.readAnswer("{\"reply\":\"Xin chào!\"}", usable), {kind: "reply", text: "Xin chào!"});
  // A call to a tool that was not offered is dropped, and so is a broken answer's JSON.
  assert.deepEqual(ToolPrompt.readAnswer("{\"tool_calls\":[{\"name\":\"delete_everything\",\"arguments\":{}}]}", usable).kind, "reply");
  assert.deepEqual(ToolPrompt.readAnswer("not json", usable), {kind: "reply", text: "not json"});
});

test("events follow the OpenAI streaming format the runtime reads", () => {
  const calls = EventStream.encode({kind: "calls", calls: [{name: "a", arguments: {x: 1}}, {name: "b", arguments: {}}]}, "nokey/test", "id1", null);
  const chunks = calls.filter((e) => e !== "data: [DONE]\n\n").map((e) => JSON.parse(e.slice(6)));
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].index, 0);
  assert.equal(chunks[1].choices[0].delta.tool_calls[0].index, 1);
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].function.arguments, "{\"x\":1}");
  assert.equal(chunks.at(-1).choices[0].finish_reason, "tool_calls");
  assert.equal(calls.at(-1), "data: [DONE]\n\n");
  const reply = EventStream.encode({kind: "reply", text: "a".repeat(60)}, "m", "id2", {total_tokens: 3});
  const text = reply.slice(0, 3).map((e) => JSON.parse(e.slice(6)).choices[0].delta.content).join("");
  assert.equal(text, "a".repeat(60));
  assert.equal(JSON.parse(reply.at(-2).slice(6)).usage.total_tokens, 3);
});

test("an earlier answer goes back exactly as the model wrote it", async () => {
  const { AnswerMemory } = await import("../translate.js");
  const usable = ToolPrompt.usableTools(TOOLS);
  const memory = new Map();
  const raw = "<think>\n</think>\n{\"tool_calls\": [{\"name\": \"website_add_to_cart\", \"arguments\": {\"id\": \"chay\", \"quantity\": 1}}]}";
  const answer = ToolPrompt.readAnswer(raw, usable);
  AnswerMemory.remember(memory, answer, "nokey-1", raw);
  AnswerMemory.remember(memory, {kind: "reply", text: "Done."}, "nokey-2", "{\"reply\": \"Done.\"}");
  const messages = ToolPrompt.messages([
    {role: "system", content: "S"},
    {role: "user", content: "Add a vegetarian plate."},
    {role: "assistant", content: null, tool_calls: [{id: EventStream.callId("nokey-1", 0), type: "function", function: {name: "website_add_to_cart", arguments: "{\"id\":\"chay\",\"quantity\":1}"}}]},
    {role: "tool", tool_call_id: EventStream.callId("nokey-1", 0), content: "{\"ok\":true}"},
    {role: "assistant", content: "Done."},
    {role: "user", content: "Thanks"},
  ], usable, memory);
  assert.equal(messages[2].content, raw);
  assert.equal(messages[4].content, "{\"reply\": \"Done.\"}");
});

test("a call that repeats one made since the visitor's last message is caught", () => {
  const history = [
    {role: "user", content: "Add a plate."},
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_add_to_cart", arguments: "{\"quantity\":1,\"id\":\"chay\"}"}}]},
    {role: "tool", tool_call_id: "c1", content: "{\"ok\":true}"},
  ];
  assert.equal(ToolPrompt.repeatsEarlierCall(history, [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1}}]), true);
  assert.equal(ToolPrompt.repeatsEarlierCall(history, [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 2}}]), false);
  // A new visitor message starts over: the same call is then a new request.
  assert.equal(ToolPrompt.repeatsEarlierCall([...history, {role: "assistant", content: "Done."}, {role: "user", content: "Again"}],
    [{name: "website_add_to_cart", arguments: {id: "chay", quantity: 1}}]), false);
});

test("a reply cut off before its JSON closes still reads as text", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  assert.deepEqual(ToolPrompt.readAnswer("{\"reply\":\"| Dish | Spicy |\\n| Cơm tấm sườn | No", usable),
    {kind: "reply", text: "| Dish | Spicy |\n| Cơm tấm sườn | No…"});
  assert.deepEqual(ToolPrompt.readAnswer("{\"reply\":\"Half an escape \\u00", usable), {kind: "reply", text: "Half an escape …"});
});

test("reply text is read while the model is still writing", async () => {
  const { ReplyStream } = await import("../translate.js");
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

test("a condensed history matches the full transcript it came from", () => {
  const m = (role, content) => ({role: role, content: content});
  const transcript = [m("system", "S"), m("user", "P"), m("assistant", "R"), m("user", "u1"), m("assistant", "call"), m("user", "result"), m("assistant", "reply1")];
  assert.equal(ToolPrompt.isPrefix(transcript.slice(0, 3), transcript), true);
  assert.equal(ToolPrompt.isPrefix([m("system", "X")], transcript), false);
  assert.equal(ToolPrompt.isCondensedFrom([m("system", "S"), m("user", "P"), m("assistant", "R"), m("user", "u1"), m("assistant", "reply1")], transcript), true);
  // A different reply, or a message the transcript never had, does not match.
  assert.equal(ToolPrompt.isCondensedFrom([m("system", "S"), m("user", "u1"), m("assistant", "other")], transcript), false);
  assert.equal(ToolPrompt.isCondensedFrom([m("system", "S"), m("user", "u9"), m("assistant", "reply1")], transcript), false);
});


test("tool results are compacted without losing facts", () => {
  const compact = ToolPrompt.compactResult(JSON.stringify({
    status: "succeeded",
    result: {
      menu: [{id: "chay", name: "Cơm tấm chay", spicy: false, note: "", tags: ["vegan", "no fish sauce"]}],
      cart: {version: 3, lines: []},
      latestOrder: null,
    },
  }));
  assert.equal(compact, "status: succeeded\nresult:\n  menu:\n    - id: chay; name: Cơm tấm chay; spicy: false; tags: vegan, no fish sauce\n  cart:\n    version: 3");
  assert.equal(ToolPrompt.compactResult("Error from tool: no"), "Error from tool: no");
});

test("the prompt asks for the visitor's language, short replies, one item per line and no emoji", () => {
  const text = ToolPrompt.toolInstructions(ToolPrompt.usableTools(TOOLS));
  assert.match(text, /LANGUAGE: write every reply in the language of the visitor's latest message/);
  assert.match(text, /FORMAT: keep each reply short/);
  assert.match(text, /put each on its own line as a Markdown list item that starts with "- "/);
  assert.match(text, /Do not use emoji/);
});

test("replies lose their emoji, and the reply sent back still finds the model's answer", () => {
  assert.equal(ToolPrompt.withoutEmoji("Không cay: 🇻\n- Cơm tấm sườn 🍽️\n- 1 × Trà đá: 6.000 ₫ 👍🏽"), "Không cay:\n- Cơm tấm sườn\n- 1 × Trà đá: 6.000 ₫ ");
  assert.equal(ToolPrompt.withoutEmoji("2 people, 10:30, #3"), "2 people, 10:30, #3");
  // The runtime sends back what the visitor saw: pieces without emoji, put together.
  const pieces = ["The order is: ", "🇻 Vietnam", " time 14:05"].map((piece) => ToolPrompt.withoutEmoji(piece)).join("");
  assert.equal(AnswerMemory.replyKey(pieces), AnswerMemory.replyKey("The order is: 🇻 Vietnam time 14:05"));
});
test("an example can show a tool's result and the reply after it", () => {
  const tools = ToolPrompt.usableTools(TOOLS);
  const text = ToolPrompt.toolInstructions(tools, [{
    visitor: "One sườn for An",
    answer: {plan: "add it", next: "website_add_to_cart", tool_calls: [{name: "website_add_to_cart", arguments: {id: "suon", quantity: 1, person: "An"}}]},
    result: "status: succeeded\nresult:\n  ok: true\n  placed: false",
    reply: {plan: "say what was added", next: "reply", language: "English", reply: "Added to your order:\n- An: 1 × Cơm tấm sườn"},
  }]);
  assert.match(text, /Visitor: One sườn for An\nAnswer: \{"plan":"add it","next":"website_add_to_cart"/);
  assert.match(text, /\nResult of website_add_to_cart:\nstatus: succeeded\nresult:\n  ok: true\n  placed: false\nAnswer: \{"plan":"say what was added","next":"reply"/);
  // A result with no reply after it is left out.
  const half = ToolPrompt.toolInstructions(tools, [{visitor: "x", answer: {plan: "p", next: "website_add_to_cart", tool_calls: []}, result: "r"}]);
  assert.doesNotMatch(half, /Result of/);
});
test("a partly written answer tells its plan, then its next step once written in full", () => {
  assert.deepEqual(ToolPrompt.progressOf(""), {plan: "", next: null});
  assert.deepEqual(ToolPrompt.progressOf('{"plan":"add the dishes to the ord'), {plan: "add the dishes to the ord", next: null});
  assert.deepEqual(ToolPrompt.progressOf('{"plan":"say \\"hi\\"\\u00'), {plan: "say \"hi\"", next: null});
  assert.deepEqual(ToolPrompt.progressOf('{"plan":"add them","next":"website_add_to_c'), {plan: "add them", next: null});
  assert.deepEqual(ToolPrompt.progressOf('{"plan":"add them","next":"website_add_to_cart","tool_calls":[{"name":"web'), {plan: "add them", next: "website_add_to_cart"});
  assert.deepEqual(ToolPrompt.progressOf('{"plan":"answer","next":"reply","language":"French","reply":"Bonj'), {plan: "answer", next: "reply"});
  // A "plan" inside a reply is not the answer's plan.
  assert.deepEqual(ToolPrompt.progressOf('{"next":"reply","reply":"{\\"plan\\":\\"x\\"}"}'), {plan: "", next: "reply"});
});
test("an enum the description already names is left out of the prompt", () => {
  const described = ToolPrompt.describeSchema({type: "string", enum: ["suon", "chay"], description: "Menu id: suon = pork; chay = vegetarian."});
  assert.equal(described.enum, undefined);
  assert.equal(ToolPrompt.describeSchema({type: "string", enum: ["a", "b"], description: "A letter."}).enum.length, 2);
});


test("the language of a message is told from its script or its common words", () => {
  const cases = {
    "Món nào không cay?": "Vietnamese",
    "Add a cơm tấm sườn bì chả for Minh, please": "English",
    "Quels plats sont végétariens ?": "French",
    "営業時間は？": "Japanese",
    "有什么素食？": "Chinese",
    "채식 메뉴 있어요?": "Korean",
    "¿Qué platos son vegetarianos?": "Spanish",
    "Какие блюда вегетарианские?": "Russian",
  };
  for (const [text, language] of Object.entries(cases)) {
    assert.equal(ToolPrompt.detectLanguage(text), language, text);
  }
  // A dish name alone says nothing about the visitor's language.
  assert.equal(ToolPrompt.detectLanguage("sườn bì chả"), null);
  assert.equal(ToolPrompt.languageReminder("sườn bì chả", false), "(Language of this message: the same as the message above.)");
  assert.match(ToolPrompt.languageReminder("sườn bì chả", true), /same language as the visitor's message: "sườn bì chả"/);
});


test("a reply after a plan is read while it is written", async () => {
  const { ReplyStream } = await import("../translate.js");
  const reader = new ReplyStream();
  const raw = "{\"plan\": \"answer from the menu, \\\"reply\\\" lists\", \"next\": \"reply\", \"language\": \"Vietnamese\", \"reply\": \"Có 4 món chay.\"}";
  let out = "";
  for (let end = 1; end <= raw.length; end += 1) {
    out += reader.feed(raw.slice(0, end));
  }
  assert.equal(out, "Có 4 món chay.");
  assert.deepEqual(ToolPrompt.readAnswer(raw, []), {kind: "reply", text: "Có 4 món chay."});
  assert.deepEqual(ToolPrompt.readAnswer("{\"plan\":\"x\",\"reply\":\"Cut of", []), {kind: "reply", text: "Cut of…"});
});


test("the site's examples go in the prompt only when their tools are offered", () => {
  const usable = ToolPrompt.usableTools(TOOLS);
  const examples = [
    {visitor: "Add a plate for An", answer: {plan: "add", next: "website_add_to_cart", tool_calls: []}},
    {visitor: "Book a room", answer: {plan: "book", next: "website_book_room", tool_calls: []}},
    {visitor: "Hours?", note: "the order is empty", answer: {plan: "answer", next: "reply", language: "English", reply: "6 to 21"}},
  ];
  const text = ToolPrompt.toolInstructions(usable, examples);
  assert.match(text, /EXAMPLES of good answers/);
  assert.match(text, /Visitor: Add a plate for An/);
  assert.match(text, /\[From the page, not from the visitor: the order is empty\]/);
  assert.doesNotMatch(text, /Book a room/);
  assert.doesNotMatch(ToolPrompt.toolInstructions(usable), /EXAMPLES/);
});

test("a kept reply is found again whatever its white space", async () => {
  const { AnswerMemory } = await import("../translate.js");
  assert.equal(AnswerMemory.replyKey("  Xin chào!\n"), AnswerMemory.replyKey("Xin chào!"));
});
