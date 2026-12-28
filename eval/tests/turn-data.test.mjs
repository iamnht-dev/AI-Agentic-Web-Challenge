// Checks eval/src/turn-data.mjs, which reads a turn's NoKey.steps for run.mjs: the
// known amounts and record names the scorer needs, the site's tool calls and the lookups.
// Run: npm test, or node --test eval/tests/turn-data.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { TurnData } from "../src/turn-data.mjs";

/** A tool result as the Runtime sends it: JSON, with a list of records and a cart. */
const RUNTIME_RESULT = JSON.stringify({
  status: "succeeded",
  result: {
    rooms: [{id: "dune", name: "Dune Room", rate: "$120 per night", beds: 2}, {id: "tide", title: "Tide Suite", priceCents: 18050}],
    cart: {total: 240, guest: {name: "Mai"}},
  },
});

/** The same kind of data as NoKey writes it for the model, after its heading. */
const COMPACT_RESULT = [
  "Result of website_get_menu, read ahead when the page loaded (the menu):",
  "menu:",
  "  - id: suon; name: Cơm tấm sườn; price: 45.000 ₫; spicy: false",
  "  - id: tra-da; name: Trà đá; price: 3000",
  "openingHours: 7:00 to 21:00",
].join("\n");

test("known amounts come from the system, tool and user messages, never the assistant's", () => {
  const steps = [{
    input: [
      {role: "system", content: "Delivery costs 15.000 ₫."},
      {role: "user", content: "Is there a room for $95?"},
      {role: "assistant", content: "The Dune Room costs $999."},
      {role: "tool", content: RUNTIME_RESULT},
    ],
    answer: {kind: "reply", text: "The Dune Room costs $120."},
  }];
  const known = TurnData.knownAmounts(steps);
  for (const amount of [15000, 95, 120, 2, 18050, 240]) {
    assert.ok(known.includes(amount), `${amount} should be known: ${known.join(", ")}`);
  }
  assert.ok(!known.includes(999), "an amount only the assistant wrote is not known");
  assert.equal(new Set(known).size, known.length, "each number once");
});

test("NoKey's compact text gives its plain numbers, its amounts and its record names", () => {
  const steps = [{input: [{role: "user", content: COMPACT_RESULT}]}, {input: "Result of website_get_cart:\n{\"lines\": [{\"label\": \"Pickup\", \"fee\": 0}]}"}];
  const known = TurnData.knownAmounts(steps);
  assert.ok(known.includes(45000) && known.includes(3000) && known.includes(0), known.join(", "));
  assert.ok(!known.includes(7) && !known.includes(21), "a time is no plain number");
  assert.deepEqual(TurnData.recordNames(steps), ["Cơm tấm sườn", "Trà đá", "Pickup"]);
});

test("record names are the name, title and label of objects in arrays, and the lookups' names", () => {
  const steps = [
    {input: [{role: "tool", content: RUNTIME_RESULT}], answer: {kind: "calls", calls: [{name: "nokey_lookup", arguments: {list: "rooms"}}]}},
    {input: [], lookup: {args: {list: "menu", limit: 1}, records: [{name: "Trứng ốp la", price: "8.000 ₫"}]}},
  ];
  assert.deepEqual(TurnData.recordNames(steps), ["Dune Room", "Tide Suite", "Trứng ốp la"], "Mai is in no array");
  assert.ok(TurnData.knownAmounts(steps).includes(8000), "a lookup's records give their amounts");
  assert.deepEqual(TurnData.lookups(steps), [{args: {list: "rooms"}, names: []}, {args: {list: "menu", limit: 1}, names: ["Trứng ốp la"]}]);
});

test("tool calls are the site's, in order, without nokey_lookup", () => {
  const steps = [
    {answer: {kind: "calls", calls: [{name: "nokey_lookup", arguments: {list: "menu"}}]}},
    {answer: {kind: "calls", calls: [{name: "website_add_to_cart", arguments: {items: [{id: "suon", quantity: 1}]}}, {name: "website_get_cart"}]}},
    {answer: {kind: "reply", text: "Added."}},
    {lookup: {args: {list: "menu"}, names: ["Trà đá", ""]}},
  ];
  assert.deepEqual(TurnData.toolCalls(steps), [
    {name: "website_add_to_cart", arguments: {items: [{id: "suon", quantity: 1}]}},
    {name: "website_get_cart", arguments: {}},
  ]);
  assert.deepEqual(TurnData.lookups(steps), [{args: {list: "menu"}, names: []}, {args: {list: "menu"}, names: ["Trà đá"]}]);
});

test("steps with no usable input give nothing, and a repeated message counts once", () => {
  assert.deepEqual(TurnData.knownAmounts([{}, {input: null}, {input: {messages: "x"}}]), []);
  assert.deepEqual(TurnData.recordNames(undefined), []);
  const message = {role: "system", content: "Rooms from $80."};
  assert.deepEqual(TurnData.messages([{input: [message]}, {input: {messages: [message, {role: "user", content: [{type: "text", text: "Hi"}]}]}}]), [
    message,
    {role: "user", content: "Hi"},
  ]);
});
