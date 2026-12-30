import assert from "node:assert/strict";
import test from "node:test";
import { lookupReply } from "../../src/core/lookup-reply.js";
import { ask, call, lookup, make, menuSession, pieces, reply, request, scripted } from "./scripted-model.mjs";

const rice = {list: "menu", filters: [{field: "category", op: "equals", value: "rice"}], sortBy: "price", order: "smallest first", limit: 1};
function recordsSession() { const session = menuSession(); session.options.lookupReplies = "records"; return session; }

test("records mode renders the exact lookup values instead of invented prose or prices", async () => {
  const model = scripted(lookup(rice), reply("Cơm tấm chay: 99.000 ₫"));
  const made = make(recordsSession(), model);
  const chunks = await ask(made, request({role: "user", content: "Which rice dish is cheapest?"}));
  assert.equal(pieces(chunks).join(""), "- Cơm tấm chay: 40.000 ₫");
  assert.equal(model.runs.length, 2, "no extra model correction generation");
  assert.deepEqual(made.pauses, [], "deterministic data is sent without synthetic typing delays");
  assert.equal(made.responder.steps.at(-1).guard, "lookup-records");
  assert.doesNotMatch(JSON.stringify(chunks), /99.000|nokey_lookup/);
});

test("records mode keeps every matching record when the model's reply omits one", async () => {
  const all = {...rice, sortBy: "", limit: 0};
  const made = make(recordsSession(), scripted(lookup(all), reply("Cơm tấm chay")));
  const text = pieces(await ask(made, request({role: "user", content: "Which rice dishes?"}))).join("");
  assert.equal(text, "- Cơm tấm sườn\n- Cơm tấm chay");
});

test("a lookup followed by an action still forwards that action", async () => {
  const made = make(recordsSession(), scripted(lookup(rice), call("website_add_to_cart", {id: "chay", quantity: 1})));
  const chunks = await ask(made, request({role: "user", content: "Add the cheapest rice dish"}));
  const calls = chunks.flatMap(chunk => chunk.choices?.[0]?.delta?.tool_calls ?? []);
  assert.equal(calls.length, 1); assert.equal(calls[0].function.name, "website_add_to_cart");
  assert.equal(pieces(chunks).length, 0);
});

test("multiple lookups, errors, empty results and default mode retain model handling", () => {
  const valid = {ok: true, rows: [{name: "A"}], numberFields: []};
  assert.equal(lookupReply({}, [valid]), null);
  assert.equal(lookupReply({lookupReplies: "records"}, [valid, valid]), null);
  assert.equal(lookupReply({lookupReplies: "records"}, [{ok: false, rows: []}]), null);
  assert.equal(lookupReply({lookupReplies: "records"}, [{ok: true, rows: []}]), null);
});


test("toolbox agents keep their own replies instead of getting front-chat record presentation", async () => {
  const session = recordsSession(); session.chatSystem = "Front chat";
  const made = make(session, scripted(lookup(rice), reply("Cơm tấm chay")));
  const chunks = await ask(made, {messages: [{role: "system", content: "Toolbox agent"}, {role: "user", content: "Find the cheapest rice dish"}], tools: []});
  assert.equal(pieces(chunks).join(""), "Cơm tấm chay");
  assert.notEqual(made.responder.steps.at(-1).guard, "lookup-records");
});
