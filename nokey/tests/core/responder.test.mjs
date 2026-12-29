// Checks the generations the responder runs for one request (Requirements 2.2, 3.4,
// 3.5, 4.2, 4.6, 4.7, 5.1 and 5.2): with default options it answers from the request
// alone, its lookups stay inside NoKey, at most two to a request, and its guards
// replace or retry a reply before the visitor sees it. NoKey.steps records each
// generation with its whole input. responder-output.test.mjs checks what goes out.
// A scripted model takes the place of WebLLM (scripted-model.mjs), so no test needs
// WebGPU or a browser.
// Run: npm test, or node --test nokey/tests/core/responder.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Guards } from "../../src/core/guards.js";
import { Session } from "../../src/core/session.js";
import { GivenValues } from "../../src/grounding/given-values.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { FACTS, SYSTEM, TOOLS, ask, call, finishOf, lookup, make, menuSession, offersLookup, pieces, reply, request, scripted } from "./scripted-model.mjs";

test("with default options, a request is answered from its system prompt, tools and tool results", async () => {
  const model = scripted(reply("Cơm tấm chay: 40.000 ₫."));
  const made = make(new Session(), model);
  const chunks = await ask(made, request(
    {role: "user", content: "Cơm tấm chay giá bao nhiêu?"},
    {role: "assistant", content: null, tool_calls: [{id: "c1", type: "function", function: {name: "website_get_restaurant_state", arguments: "{}"}}]},
    {role: "tool", tool_call_id: "c1", content: JSON.stringify(FACTS.result)},
  ));
  assert.equal(model.runs.length, 1);
  const [{messages, schema}] = model.runs;
  assert.equal(messages[0].role, "system");
  assert.ok(messages[0].content.startsWith(`${SYSTEM}\n\n`));
  assert.match(messages[0].content, /- website_add_to_cart: Adds dishes to the order\./);
  const result = messages.find((message) => message.content.startsWith("Result of website_get_restaurant_state:"));
  assert.ok(result, "the tool result reaches the model");
  assert.match(result.content, /Cơm tấm chay/);
  assert.match(result.content, /Lists that nokey_lookup can filter and sort:\n- menu \(4 records\)/);
  // The result brought a list, so the grammar offers the lookup next to the site's tools.
  assert.ok(offersLookup(schema));
  assert.ok(JSON.stringify(schema).includes("\"next\":{\"const\":\"website_add_to_cart\"}"));
  assert.equal(pieces(chunks).join(""), "Cơm tấm chay: 40.000 ₫.");
  assert.equal(finishOf(chunks), "stop");
});

test("a lookup's result reaches the next generation, and neither the call nor the result reaches the Runtime", async () => {
  const args = {list: "menu", filters: [{field: "category", op: "notEquals", value: "drink"}], sortBy: "price", order: "smallest first", limit: 1};
  const model = scripted(lookup(args), reply("Món rẻ nhất là Trứng ốp la: 8.000 ₫."));
  const made = make(menuSession(), model);
  const chunks = await ask(made, request({role: "user", content: "Món nào rẻ nhất mà không phải đồ uống?"}));
  assert.equal(model.runs.length, 2);
  const [first, second] = model.runs;
  assert.ok(offersLookup(first.schema));
  // The second generation goes on from the first: its answer, then the lookup's result.
  assert.deepEqual(second.messages.slice(0, first.messages.length), first.messages);
  assert.deepEqual(second.messages.at(-2), {role: "assistant", content: lookup(args)});
  const result = second.messages.at(-1);
  assert.equal(result.role, "user");
  assert.ok(result.content.startsWith([
    "Result of nokey_lookup (menu: category notEquals drink; by price, smallest first; limit 1):",
    "1 record, sorted by price, smallest first:",
    "- Trứng ốp la; price: 8.000 ₫; category: side; spicy: false",
  ].join("\n")));
  assert.match(result.content, /Report only what the results say happened/);
  // The Runtime gets the reply alone.
  assert.equal(pieces(chunks).join(""), "Món rẻ nhất là Trứng ốp la: 8.000 ₫.");
  assert.doesNotMatch(JSON.stringify(chunks), /nokey_lookup|tool_calls|Result of/);
  // NoKey.steps: one step per generation, with its whole input, and the lookup's call,
  // names and records.
  const steps = made.responder.steps;
  assert.deepEqual(steps.map((step) => step.input), [first.messages, second.messages]);
  assert.deepEqual(steps.map((step) => [step.kind, step.guard]), [["lookup", null], ["reply", null]]);
  assert.deepEqual(steps[0].lookup, {args: args, ok: true, names: ["Trứng ốp la"], records: [FACTS.result.menu[2]]});
  assert.equal(steps[1].sent, "Món rẻ nhất là Trứng ốp la: 8.000 ₫.");
  assert.deepEqual(steps[1].verdict.strayNames, []);
});

test("a request runs at most two lookups, an error among them, and then offers none", async () => {
  const wrong = {list: "dishes", filters: [], sortBy: "", order: "smallest first", limit: 0};
  const cheapest = {list: "menu", filters: [], sortBy: "price", order: "smallest first", limit: 1};
  const model = scripted(lookup(wrong), lookup(cheapest), lookup(cheapest), reply("Trà đá: 3.000 ₫"));
  const made = make(menuSession(), model);
  const chunks = await ask(made, request({role: "user", content: "Món nào rẻ nhất?"}));
  // The answer grammar keeps the lookup, so its text stays the same; code turns the
  // third call away, and the reply's grammar comes next.
  assert.deepEqual(model.runs.map((run) => offersLookup(run.schema)), [true, true, true, false]);
  assert.equal(new Set(model.runs.slice(0, 3).map((run) => JSON.stringify(run.schema))).size, 1);
  // The error names the lists there are, and counts as a lookup.
  assert.match(model.runs[1].messages.at(-1).content, /^Error from nokey_lookup: there is no list "dishes"\. The lists are: menu\./);
  const steps = made.responder.steps;
  assert.deepEqual(steps.slice(0, 2).map((step) => [step.lookup.ok, step.lookup.names]), [[false, []], [true, ["Trà đá"]]]);
  // A third call, which only a scripted model can make past the grammar, is not run.
  assert.deepEqual([steps[2].guard, steps[2].lookup], ["lookup-limit", undefined]);
  assert.deepEqual(model.runs[3].schema, ToolPrompt.replySchema());
  assert.equal(pieces(chunks).join(""), "Trà đá: 3.000 ₫");
});

test("a reply naming records the lookup did not return becomes the lookup's records, and the next message says so", async () => {
  const rice = {list: "menu", filters: [{field: "category", op: "equals", value: "rice"}], sortBy: "price", order: "smallest first", limit: 0};
  const stray = reply("- Cơm tấm sườn: 45.000 ₫\n- Trứng ốp la: 8.000 ₫");
  const model = scripted(lookup(rice), stray, reply("Dạ, không món nào cay."));
  const session = menuSession();
  const made = make(session, model);
  const question = "Có những món cơm nào?";
  const chunks = await ask(made, request({role: "user", content: question}));
  const rows = "- Cơm tấm chay: 40.000 ₫\n- Cơm tấm sườn: 45.000 ₫";
  assert.equal(model.runs.length, 2);
  assert.equal(pieces(chunks).join(""), rows);
  const step = made.responder.steps[1];
  assert.deepEqual([step.guard, step.verdict.strayNames, step.sent], ["stray-names", ["Trứng ốp la"], rows]);
  assert.equal(session.correction, rows);
  assert.deepEqual(session.lastReply, {visitor: question, reply: rows});
  // The model's own answer stays in its conversation, and the next visitor message
  // says which reply the visitor saw.
  await ask(made, request({role: "user", content: question}, {role: "assistant", content: rows}, {role: "user", content: "Món nào cay?"}));
  const next = model.runs[2].messages;
  assert.deepEqual(next.at(-2), {role: "assistant", content: stray});
  assert.ok(next.at(-1).content.startsWith(`Món nào cay?\n\n[Not from the visitor: the visitor saw this reply in place of your last one:\n${rows}]`));
  assert.equal(session.correction, null);
});

test("a reply naming records after a lookup that found none gets one more try for a none-match sentence", async () => {
  const none = {list: "menu", filters: [{field: "category", op: "equals", value: "drink"}, {field: "price", op: "atLeast", value: 10000}], sortBy: "", order: "smallest first", limit: 0};
  const question = "Có đồ uống nào từ 10.000 ₫ không?";
  const model = scripted(lookup(none), reply("- Trà đá: 3.000 ₫"), reply("Dạ, không có đồ uống nào từ 10.000 ₫."));
  const made = make(menuSession(), model);
  const chunks = await ask(made, request({role: "user", content: question}));
  assert.equal(model.runs.length, 3);
  assert.deepEqual(model.runs[2].schema, ToolPrompt.replySchema());
  assert.equal(model.runs[2].messages.at(-1).content, Guards.note(Guards.NONE_MATCH_NOTE, question));
  // The visitor's own amount is known, so the sentence goes out as the model wrote it.
  assert.equal(pieces(chunks).join(""), "Dạ, không có đồ uống nào từ 10.000 ₫.");
  assert.equal(made.responder.steps[1].guard, "none-match");
  // A sentence that still names a record gives way to the fixed one.
  const stubborn = scripted(lookup(none), reply("- Trà đá: 3.000 ₫"), reply("Chỉ có Trà đá."));
  const again = make(menuSession(), stubborn);
  assert.equal(pieces(await ask(again, request({role: "user", content: question}))).join(""), Guards.UNCONFIRMED);
  assert.equal(again.responder.session.correction, Guards.UNCONFIRMED);
});

test("a wrong amount gets one more try with the site's values, then the fallback sentence", async () => {
  const question = "How much is the Cơm tấm sườn?";
  const fallback = (text) => JSON.stringify({plan: ToolPrompt.FALLBACK_PLAN, next: "reply", language: "English", reply: text});
  const sentence = "I could not confirm the price. The menu on this page shows it.";
  const model = scripted(reply("Cơm tấm sườn: 50.000 ₫"), reply("Cơm tấm sườn: 55.000 ₫"), fallback(sentence));
  const made = make(menuSession(), model);
  const chunks = await ask(made, request({role: "user", content: question}));
  assert.equal(model.runs.length, 3);
  const correction = model.runs[1].messages.at(-1).content;
  assert.ok(correction.startsWith([
    "Your reply has amounts that do not match the site's data: 50.000 ₫ for Cơm tấm sườn.",
    "The site's values for the records your reply names:",
    "menu:",
    "- Cơm tấm sườn; price: 45.000 ₫; category: rice; spicy: false",
  ].join("\n")));
  assert.ok(correction.endsWith("(Reply in English.)"));
  // The retry has the whole grammar: the model may still look the price up.
  assert.ok(offersLookup(model.runs[1].schema));
  assert.deepEqual(model.runs[2].schema, ToolPrompt.fallbackSchema());
  assert.equal(model.runs[2].messages.at(-1).content, Guards.note(Guards.FALLBACK_NOTE, question));
  assert.equal(pieces(chunks).join(""), sentence);
  assert.deepEqual(made.responder.steps.map((step) => [step.kind, step.guard]), [["reply", "wrong-amounts"], ["reply", "fallback"], ["fallback", null]]);
  assert.equal(made.responder.session.correction, null);
  // A fallback sentence with an amount, or a failed generation, gives the fixed one.
  for (const last of [fallback("It is about 45.000 ₫."), new Error("GPU device lost")]) {
    const shaky = scripted(reply("Cơm tấm sườn: 50.000 ₫"), reply("Cơm tấm sườn: 55.000 ₫"), last);
    const made2 = make(menuSession(), shaky);
    assert.equal(pieces(await ask(made2, request({role: "user", content: question}))).join(""), Guards.UNCONFIRMED);
    assert.equal(made2.responder.session.correction, Guards.UNCONFIRMED);
    assert.deepEqual(made2.failures, last instanceof Error ? ["GPU device lost"] : []);
  }
});

test("a reply that only repeats the visitor's message gets one more try, and a second echo goes out as it is", async () => {
  const question = "空港まで迎えに来てもらえますか？";
  const model = scripted(reply("空港まで 迎えに来てもらえますか?"), reply("空港への送迎はありません。"));
  const made = make(menuSession(), model);
  const chunks = await ask(made, request({role: "user", content: question}));
  assert.equal(model.runs.length, 2);
  assert.equal(model.runs[1].messages.at(-1).content, Guards.note(Guards.ECHO_NOTE, question));
  assert.match(JSON.stringify(model.runs[1].schema), /website_add_to_cart/);
  assert.equal(pieces(chunks).join(""), "空港への送迎はありません。");
  assert.deepEqual(made.responder.steps.map((step) => step.guard), ["echo", null]);
  const stubborn = scripted(reply(question), reply(question));
  const again = make(menuSession(), stubborn);
  assert.equal(pieces(await ask(again, request({role: "user", content: question}))).join(""), question);
  assert.deepEqual(again.responder.steps.map((step) => step.guard), ["echo", null]);
  assert.equal(Guards.echoes("Quán có giao hàng không", "Quán có giao hàng không?"), true);
  assert.equal(Guards.echoes("Có, quán có giao hàng.", "Quán có giao hàng không?"), false);
  // A greeting answered with the same greeting is a reply.
  assert.equal(Guards.echoes("Xin chào!", "Xin chào"), false);
});

test("a first line that only repeats the visitor's question is dropped before the check, and the rest goes out", async () => {
  const question = "月曜日は営業していますか？";
  const model = scripted(reply(`${question}\n\n答え: 月曜日は休業しています。`));
  const made = make(menuSession(), model);
  assert.equal(pieces(await ask(made, request({role: "user", content: question}))).join(""), "答え: 月曜日は休業しています。");
  assert.equal(model.runs.length, 1);
  assert.deepEqual(made.responder.steps.map((step) => step.guard), ["echo-line"]);
  assert.equal(made.responder.session.correction, null);
  // Only a first line that is the question, with more lines after it, goes.
  assert.equal(Guards.withoutEcho("Có giao hàng không?\nCó, trong 3 km.", "Có giao hàng không?"), "Có, trong 3 km.");
  assert.equal(Guards.withoutEcho("Có giao hàng không?", "Có giao hàng không?"), "Có giao hàng không?");
  assert.equal(Guards.withoutEcho("Có, trong 3 km.\nCó giao hàng không?", "Có giao hàng không?"), "Có, trong 3 km.\nCó giao hàng không?");
  assert.equal(Guards.withoutEcho("Xin chào\nTôi giúp gì được?", "Xin chào"), "Xin chào\nTôi giúp gì được?");
});

test("a site tool call with a code-like value nobody gave gets one more try with a note, and the next answer goes as it is", async () => {
  const question = "Thêm 1 phần phở bò";
  const invented = call("website_add_to_cart", {id: "MON-001", quantity: 1});
  const model = scripted(invented, reply("Quán không có phở bò. Bạn muốn món nào?"));
  const made = make(menuSession(), model);
  assert.equal(pieces(await ask(made, request({role: "user", content: question}))).join(""), "Quán không có phở bò. Bạn muốn món nào?");
  assert.equal(model.runs.length, 2);
  const note = GivenValues.note([{tool: "website_add_to_cart", argument: "id", value: "MON-001"}]);
  assert.equal(model.runs[1].messages.at(-1).content, Guards.note(note, question));
  assert.match(JSON.stringify(model.runs[1].schema), /website_add_to_cart/);
  assert.deepEqual(made.responder.steps.map((step) => step.guard), ["invented-value", null]);
  // The same call again goes to the Runtime.
  const stubborn = make(menuSession(), scripted(invented, invented));
  assert.equal(finishOf(await ask(stubborn, request({role: "user", content: question}))), "tool_calls");
  assert.deepEqual(stubborn.responder.steps.map((step) => step.guard), ["invented-value", null]);
  // A word of the site's instructions gives no value.
  const told = make(menuSession(), scripted(call("website_add_to_cart", {id: "assistant", quantity: 1}), reply("Bạn muốn món nào?")));
  await ask(told, request({role: "user", content: question}));
  assert.deepEqual(told.responder.steps.map((step) => step.guard), ["invented-value", null]);
  // An id from the facts read ahead, and a code the visitor wrote another way, go at once.
  for (const [visitor, id] of [["Thêm 1 trà đá", "tra-da"], ["Thêm món mã AB 12", "ab-12"]]) {
    const plain = make(menuSession(), scripted(call("website_add_to_cart", {id: id, quantity: 1})));
    assert.equal(finishOf(await ask(plain, request({role: "user", content: visitor}))), "tool_calls");
    assert.deepEqual(plain.responder.steps.map((step) => step.guard), [null]);
  }
});

test("a reply repeating the last turn's for a new message gets one more try, and the same again goes out as it is", async () => {
  const same = "Cô Ba bán cơm tấm.";
  const model = scripted(reply(same), reply(same), reply("Cô Ba bán\ncơm tấm."));
  const session = menuSession();
  const made = make(session, model);
  await ask(made, request({role: "user", content: "Xin chào"}));
  assert.deepEqual(session.lastReply, {visitor: "Xin chào", reply: same});
  const question = "Quán có giao hàng không?";
  const chunks = await ask(made, request({role: "user", content: "Xin chào"}, {role: "assistant", content: same}, {role: "user", content: question}));
  assert.equal(model.runs.length, 3);
  const retry = model.runs[2];
  assert.deepEqual(retry.messages.at(-2), {role: "assistant", content: reply(same)});
  assert.equal(retry.messages.at(-1).content, Guards.note(Guards.REPEAT_NOTE, question));
  // The new message may need a tool, so the retry has the whole grammar.
  assert.match(JSON.stringify(retry.schema), /website_add_to_cart/);
  assert.equal(pieces(chunks).join(""), "Cô Ba bán\ncơm tấm.");
  assert.deepEqual(made.responder.steps.slice(1).map((step) => step.guard), ["repeated-reply", null]);
  // The same message again, or a request for an agent the site's agents call, gets no
  // more tries.
  const quiet = scripted(reply(same), reply(same));
  const other = make(menuSession(), quiet);
  other.responder.session.lastReply = {visitor: question, reply: same};
  await ask(other, request({role: "user", content: "Xin chào"}, {role: "assistant", content: "Chào bạn!"}, {role: "user", content: question}));
  await ask(other, {messages: [{role: "system", content: "You take orders."}, {role: "user", content: "Add a plate."}], tools: TOOLS});
  assert.equal(quiet.runs.length, 2);
  assert.deepEqual(other.responder.session.lastReply, {visitor: question, reply: same});
});
