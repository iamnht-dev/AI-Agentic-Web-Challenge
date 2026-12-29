// Checks nokey_lookup: the design's call and result, each operator of each field kind,
// records with no value, the stable sort both ways, the limit with its ties, no match,
// the errors for unknown names and other refused calls, amount fields, the grammar's
// branches, the lists note and the replacement reply.
// Run: npm test, or node --test nokey/tests/grounding/lookup.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { LookupSchema } from "../../src/grounding/lookup-schema.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";

/**
 * The Demo_Site's menu, as the design's Data_Index list holds it.
 */
const MENU = [
  ["suon", "Cơm tấm sườn", "45.000 ₫", "rice", false],
  ["suon-bi-cha", "Cơm tấm sườn bì chả", "60.000 ₫", "rice", false],
  ["suon-sa-ot", "Cơm tấm sườn sả ớt", "50.000 ₫", "rice", true],
  ["ga-nuong", "Cơm tấm gà nướng", "50.000 ₫", "rice", false],
  ["chay", "Cơm tấm chay", "40.000 ₫", "rice", false],
  ["trung-op-la", "Trứng ốp la", "8.000 ₫", "side", false],
  ["canh-kho-qua", "Canh khổ qua", "20.000 ₫", "side", false],
  ["tra-da", "Trà đá", "3.000 ₫", "drink", false],
  ["ca-phe-sua-da", "Cà phê sữa đá", "20.000 ₫", "drink", false],
].map(([id, name, price, category, spicy]) => ({id, name, price, category, spicy}));

/**
 * A cart with a drink for two people, and its people, who have no Record_Name.
 */
const CART = {
  lines: [
    {id: "suon", name: "Cơm tấm sườn", person: "An", quantity: 1, lineTotal: "45.000 ₫"},
    {id: "tra-da", name: "Trà đá", person: "An", quantity: 1, lineTotal: "3.000 ₫"},
    {id: "tra-da", name: "Trà đá", person: "Bình", quantity: 2, lineTotal: "6.000 ₫"},
  ],
  people: [{person: "An", subtotal: "48.000 ₫"}, {person: "Bình", subtotal: "6.000 ₫"}],
};

/**
 * A guesthouse's rooms, whose rates are money in a text.
 */
const ROOMS = [
  ["harbor-view", "Harbor View Room", 2, "$145.00", "$175.00"],
  ["lantern", "Lantern Room", 3, "$125.00", "$150.00"],
  ["garden", "Garden Room", 2, "$135.00", "$160.00"],
  ["net-loft", "Net Loft Suite", 4, "$210.00", "$250.00"],
].map(([id, name, sleeps, night, weekend]) => ({id, name, sleeps, rates: `${night} a night, ${weekend} on Friday and Saturday nights`}));

/**
 * Harbor tours, some with no value for a number, a boolean or a choice field.
 */
const TOURS = [
  {name: "Seal Rocks Cruise", minAge: 0, accessible: true, note: "Binoculars on board"},
  {name: "Sunset Sail", minAge: 12, accessible: false, note: "Bring a jacket"},
  {name: "Harbor Lights", accessible: true},
  {name: "Lighthouse Walk", minAge: 8, note: null},
  {name: "Island Hop", accessible: false},
];

/**
 * Make an index from one tool result.
 *
 * :param value: The tool result.
 * :return: The index.
 */
function indexOf(value) {
  const index = new DataIndex();
  index.add("website_get_state", value);
  return index;
}

/**
 * The Demo_Site's index: menu, cart.lines and cart.people.
 */
const RESTAURANT = indexOf({menu: MENU, cart: CART});

/**
 * Run a call with the keys it leaves out at the grammar's neutral values, and give the
 * Record_Names it returns.
 *
 * :param index: The index.
 * :param list: The list's name.
 * :param filters: The filters, as [field, op, value].
 * :param more: Other keys of the call, such as {sortBy: "price"}.
 * :return: The names, in order.
 */
function names(index, list, filters, more = {}) {
  const call = {list, filters: filters.map(([field, op, value]) => ({field, op, value})), sortBy: "", order: "smallest first", limit: 0, ...more};
  const result = Lookup.run(index, call);
  assert.equal(result.ok, true, result.text);
  return result.names;
}

test("the design's call gives the design's result text", () => {
  const call = {list: "menu", filters: [{field: "category", op: "notEquals", value: "drink"}], sortBy: "price", order: "smallest first", limit: 1};
  const result = Lookup.run(RESTAURANT, call);
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows, [MENU[5]]);
  assert.deepEqual(result.names, ["Trứng ốp la"]);
  assert.deepEqual(result.call, call);
  assert.equal(result.text, [
    "Result of nokey_lookup (menu: category notEquals drink; by price, smallest first; limit 1):",
    "1 record, sorted by price, smallest first:",
    "- Trứng ốp la; price: 8.000 ₫; category: side; spicy: false",
    "Reply from these records only: name the ones that answer the visitor's question, and no record that is not listed here.",
  ].join("\n"));
});

test("the name is nokey_lookup, and the fixed description names every argument and operator", () => {
  assert.equal(Lookup.NAME, "nokey_lookup");
  for (const word of ["list", "filters", "sortBy", "order", "smallest first", "largest first", "limit", "equals", "notEquals", "contains", "notContains", "atLeast", "atMost"]) {
    assert.match(Lookup.DESCRIPTION, new RegExp(`\\b${word}\\b`), word);
  }
});

test("boolean and choice fields take equals and notEquals, and choices contains and notContains", () => {
  const notSpicy = ["Cơm tấm sườn", "Cơm tấm sườn bì chả", "Cơm tấm gà nướng", "Cơm tấm chay", "Trứng ốp la", "Canh khổ qua", "Trà đá", "Cà phê sữa đá"];
  assert.deepEqual(names(RESTAURANT, "menu", [["spicy", "equals", "true"]]), ["Cơm tấm sườn sả ớt"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["spicy", "notEquals", "true"]]), notSpicy);
  assert.deepEqual(names(RESTAURANT, "menu", [["spicy", "equals", false]]), notSpicy);
  assert.deepEqual(names(RESTAURANT, "menu", [["category", "equals", "side"]]), ["Trứng ốp la", "Canh khổ qua"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["category", "notEquals", "rice"]]), ["Trứng ốp la", "Canh khổ qua", "Trà đá", "Cà phê sữa đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["category", "contains", "RIN"]]), ["Trà đá", "Cà phê sữa đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["category", "notContains", "rice"]]), ["Trứng ốp la", "Canh khổ qua", "Trà đá", "Cà phê sữa đá"]);
});

test("text fields compare folded: case, accents, đ and white space do not count", () => {
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "contains", "ca phe"]]), ["Cà phê sữa đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "equals", "TRÀ ĐÁ"]]), ["Trà đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "equals", " tra  da "]]), ["Trà đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "notContains", "cơm tấm"]]), ["Trứng ốp la", "Canh khổ qua", "Trà đá", "Cà phê sữa đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "notEquals", "Trà đá"]]), MENU.map((item) => item.name).filter((name) => name !== "Trà đá"));
  assert.equal(Lookup.fold("Cà phê  SỮA đá\n"), "ca phe sua da");
  // Only the accents of Latin letters fold: a kana's voicing mark stays.
  assert.equal(Lookup.fold("ガイド"), "ガイド");
});

test("number fields compare the numbers that the prices stand for", () => {
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "equals", 50000]]), ["Cơm tấm sườn sả ớt", "Cơm tấm gà nướng"]);
  assert.equal(names(RESTAURANT, "menu", [["price", "notEquals", 50000]]).length, 7);
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "atLeast", 50000]]), ["Cơm tấm sườn bì chả", "Cơm tấm sườn sả ớt", "Cơm tấm gà nướng"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "atMost", 8000]]), ["Trứng ốp la", "Trà đá"]);
  // A price written as the site writes it reads as its number.
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "equals", "45.000 ₫"]]), ["Cơm tấm sườn"]);
  // A record stays only when it passes every filter.
  assert.deepEqual(names(RESTAURANT, "menu", [["category", "equals", "rice"], ["price", "atMost", 45000]]), ["Cơm tấm sườn", "Cơm tấm chay"]);
});

test("a record with no value fails equals, contains, atLeast and atMost, and passes their opposites", () => {
  const tours = indexOf({tours: TOURS});
  const aged = ["Seal Rocks Cruise", "Sunset Sail", "Lighthouse Walk"];
  assert.deepEqual(names(tours, "tours", [["minAge", "atLeast", 0]]), aged);
  assert.deepEqual(names(tours, "tours", [["minAge", "atMost", 100]]), aged);
  assert.deepEqual(names(tours, "tours", [["minAge", "equals", 0]]), ["Seal Rocks Cruise"]);
  assert.deepEqual(names(tours, "tours", [["minAge", "notEquals", 0]]), ["Sunset Sail", "Harbor Lights", "Lighthouse Walk", "Island Hop"]);
  assert.deepEqual(names(tours, "tours", [["accessible", "equals", "true"]]), ["Seal Rocks Cruise", "Harbor Lights"]);
  assert.deepEqual(names(tours, "tours", [["accessible", "notEquals", "true"]]), ["Sunset Sail", "Lighthouse Walk", "Island Hop"]);
  assert.deepEqual(names(tours, "tours", [["note", "contains", "a"]]), ["Seal Rocks Cruise", "Sunset Sail"]);
  assert.deepEqual(names(tours, "tours", [["note", "notContains", "a"]]), ["Harbor Lights", "Lighthouse Walk", "Island Hop"]);
});

test("sortBy orders by the number both ways, keeps the list's order for ties, and puts no value last", () => {
  assert.deepEqual(names(RESTAURANT, "menu", [], {sortBy: "price"}), [
    "Trà đá", "Trứng ốp la", "Canh khổ qua", "Cà phê sữa đá", "Cơm tấm chay", "Cơm tấm sườn",
    "Cơm tấm sườn sả ớt", "Cơm tấm gà nướng", "Cơm tấm sườn bì chả",
  ]);
  assert.deepEqual(names(RESTAURANT, "menu", [], {sortBy: "price", order: "largest first"}), [
    "Cơm tấm sườn bì chả", "Cơm tấm sườn sả ớt", "Cơm tấm gà nướng", "Cơm tấm sườn", "Cơm tấm chay",
    "Canh khổ qua", "Cà phê sữa đá", "Trứng ốp la", "Trà đá",
  ]);
  const tours = indexOf({tours: TOURS});
  assert.deepEqual(names(tours, "tours", [], {sortBy: "minAge"}), ["Seal Rocks Cruise", "Lighthouse Walk", "Sunset Sail", "Harbor Lights", "Island Hop"]);
  assert.deepEqual(names(tours, "tours", [], {sortBy: "minAge", order: "largest first"}), ["Sunset Sail", "Lighthouse Walk", "Seal Rocks Cruise", "Harbor Lights", "Island Hop"]);
  assert.match(Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "price", order: "largest first", limit: 0}).text, /^Result of nokey_lookup \(menu: by price, largest first\):\n9 records, sorted by price, largest first:\n/);
});

test("order says the direction in words, smallest first by default, and the old descending still reads", () => {
  const first = (call) => Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "price", limit: 1, ...call});
  assert.deepEqual(first({}).names, ["Trà đá"]);
  assert.deepEqual(first({order: "smallest first"}).names, ["Trà đá"]);
  assert.deepEqual(first({order: " Largest  First "}).names, ["Cơm tấm sườn bì chả"]);
  assert.deepEqual(first({order: "biggest"}).names, ["Trà đá"]);
  // A call in the old grammar: descending: true is largest first, unless an order says otherwise.
  assert.deepEqual(first({descending: true}).names, ["Cơm tấm sườn bì chả"]);
  assert.deepEqual(first({descending: true, order: "smallest first"}).names, ["Trà đá"]);
  assert.equal(first({descending: true}).call.order, "largest first");
  assert.equal(first({descending: true}).text.split("\n")[1], "1 record, sorted by price, largest first:");
  assert.deepEqual(LookupSchema.fixed().properties.order, {type: "string", enum: ["smallest first", "largest first"]});
});

test("a limit keeps that many records, and every later one tied with the last", () => {
  const cheapest = Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "price", op: "atLeast", value: 20000}], sortBy: "price", order: "smallest first", limit: 1});
  assert.deepEqual(cheapest.names, ["Canh khổ qua", "Cà phê sữa đá"]);
  assert.equal(cheapest.text.split("\n")[1], "2 records, sorted by price, smallest first (limit 1, plus 1 tied on price):");
  assert.deepEqual(names(RESTAURANT, "menu", [], {sortBy: "price", order: "largest first", limit: 2}), ["Cơm tấm sườn bì chả", "Cơm tấm sườn sả ớt", "Cơm tấm gà nướng"]);
  const three = Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "price", order: "largest first", limit: 3});
  assert.equal(three.rows.length, 3);
  assert.equal(three.text.split("\n")[1], "3 records, sorted by price, largest first:");
  // With no sortBy nothing ties, and records with no number tie with each other.
  assert.deepEqual(names(RESTAURANT, "menu", [], {limit: 2}), ["Cơm tấm sườn", "Cơm tấm sườn bì chả"]);
  assert.equal(names(indexOf({tours: TOURS}), "tours", [], {sortBy: "minAge", limit: 4}).length, 5);
});

test("a limit of 0 keeps every record, and a limit past 30 is cut to 30", () => {
  assert.equal(names(RESTAURANT, "menu", [], {limit: 0}).length, 9);
  const many = Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "", order: "smallest first", limit: 99});
  assert.equal(many.call.limit, 30);
  assert.equal(many.rows.length, 9);
});

test("a call that matches nothing gives no records and tells the model to say none match", () => {
  const result = Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "price", op: "atMost", value: 1000}], sortBy: "price", order: "smallest first", limit: 1});
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.names, []);
  assert.equal(result.text, [
    "Result of nokey_lookup (menu: price atMost 1000; by price, smallest first; limit 1):",
    "No record matches.",
    "Tell the visitor that none match, and name no record.",
  ].join("\n"));
  assert.ok(result.text.endsWith(Lookup.NONE_MATCH));
  assert.equal(Lookup.rowsReply(result), "");
});

test("an unknown list or field gives an error that names every list, or every field of the list", () => {
  const list = Lookup.run(RESTAURANT, {list: "dishes", filters: [], sortBy: "", order: "smallest first", limit: 0});
  assert.deepEqual(list, {
    ok: false,
    rows: [],
    names: [],
    text: "Error from nokey_lookup: there is no list \"dishes\". The lists are: menu, cart.lines, cart.people. Use one of these names.",
    call: null,
    numberFields: [],
  });
  const fields = "Error from nokey_lookup: the list menu has no field \"cost\". Its fields are: id (text), name (text), price (number), "
    + "category (choice: \"rice\", \"side\", \"drink\"), spicy (boolean). Use one of these names.";
  assert.equal(Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "cost", op: "atMost", value: 9}], sortBy: "", order: "smallest first", limit: 0}).text, fields);
  assert.equal(Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "cost", order: "smallest first", limit: 0}).text, fields);
  const empty = Lookup.run(new DataIndex(), {list: "menu", filters: [], sortBy: "", order: "smallest first", limit: 0});
  assert.equal(empty.ok, false);
  assert.equal(empty.text, "Error from nokey_lookup: there is no list \"menu\": the site's data has brought no list yet.");
});

test("a call that the grammar would not allow gives an error that says what the field takes", () => {
  const error = (filters, sortBy = "") => Lookup.run(RESTAURANT, {list: "menu", filters, sortBy, order: "smallest first", limit: 0}).text;
  assert.equal(error([{field: "price", op: "contains", value: "8"}]),
    "Error from nokey_lookup: price is a number field: its op is equals, notEquals, atLeast or atMost, not \"contains\".");
  assert.equal(error([{field: "price", op: "atMost", value: "cheap"}]), "Error from nokey_lookup: price atMost takes a number, not \"cheap\".");
  assert.equal(error([{field: "spicy", op: "equals", value: "yes"}]), "Error from nokey_lookup: spicy equals takes \"true\" or \"false\", not \"yes\".");
  assert.equal(error("spicy"), "Error from nokey_lookup: filters is a list of tests, each {field, op, value}.");
});

test("a sortBy on a field that is not a number keeps the list's order, applies no limit, and says so", () => {
  const result = Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "category", op: "equals", value: "side"}], sortBy: "name", order: "smallest first", limit: 1});
  assert.equal(result.ok, true);
  assert.deepEqual(result.names, ["Trứng ốp la", "Canh khổ qua"]);
  assert.deepEqual(result.call, {list: "menu", filters: [{field: "category", op: "equals", value: "side"}], sortBy: "", order: "smallest first", limit: 0});
  assert.deepEqual(result.text.split("\n").slice(0, 3), [
    "Result of nokey_lookup (menu: category equals side):",
    "Note: sortBy name is not a number field; the number fields are price. So the records keep the list's order, and the limit 1 was not applied.",
    "2 records:",
  ]);
  const none = indexOf({tags: [{name: "Quiet"}, {name: "Sunny"}]});
  assert.match(Lookup.run(none, {list: "tags", filters: [], sortBy: "name", order: "largest first", limit: 0}).text,
    /\nNote: sortBy name is not a number field\. So the records keep the list's order\.\n2 records:\n/);
});

test("equals filters on one field pass a record with any of their values, and say so", () => {
  const result = Lookup.run(RESTAURANT, {list: "menu", filters: [
    {field: "category", op: "equals", value: "rice"}, {field: "spicy", op: "equals", value: "false"}, {field: "category", op: "equals", value: "drink"},
  ], sortBy: "price", order: "smallest first", limit: 0});
  assert.deepEqual(result.names, ["Trà đá", "Cà phê sữa đá", "Cơm tấm chay", "Cơm tấm sườn", "Cơm tấm gà nướng", "Cơm tấm sườn bì chả"]);
  assert.deepEqual(result.text.split("\n").slice(0, 2), [
    "Result of nokey_lookup (menu: category equals rice or drink; spicy equals false; by price, smallest first):",
    "Note: the 2 equals filters on category were read as either value: a record passes with any of them.",
  ]);
  // Other filters on one field must all pass, as before.
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "notContains", "cơm"], ["name", "notContains", "trà"]]), ["Trứng ốp la", "Canh khổ qua", "Cà phê sữa đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "atLeast", 20000], ["price", "atMost", 40000]]), ["Cơm tấm chay", "Canh khổ qua", "Cà phê sữa đá"]);
});

test("equals on a text matches a text that lists it, and a text no record has is read as contained", () => {
  const dishes = indexOf({dishes: [
    {name: "Sườn", allergens: "Fish (fish sauce)"}, {name: "Bì chả", allergens: "Egg, fish (fish sauce)"},
    {name: "Chay", allergens: "Soy"}, {name: "Trứng", allergens: "Egg"}, {name: "Trà", allergens: "None"},
    {name: "Cà phê", allergens: "Milk"}, {name: "Canh", allergens: "Fish (fish sauce); celery"},
  ]});
  const listed = Lookup.run(dishes, {list: "dishes", filters: [{field: "allergens", op: "notEquals", value: "fish (fish sauce)"}], sortBy: "", order: "smallest first", limit: 0});
  assert.deepEqual(listed.names, ["Chay", "Trứng", "Trà", "Cà phê"]);
  assert.equal(listed.text.split("\n")[1],
    "Note: allergens notEquals fish (fish sauce) also counts the texts that list it among others, such as \"Egg, fish (fish sauce)\".");
  // A whole name stays exact: "Cơm tấm sườn" is not a part of "Cơm tấm sườn bì chả".
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "equals", "Cơm tấm sườn"]]), ["Cơm tấm sườn"]);
  const contained = Lookup.run(dishes, {list: "dishes", filters: [{field: "allergens", op: "equals", value: "FISH"}], sortBy: "", order: "smallest first", limit: 0});
  assert.deepEqual(contained.names, ["Sườn", "Bì chả", "Canh"]);
  assert.deepEqual(contained.call.filters, [{field: "allergens", op: "contains", value: "FISH"}]);
  assert.equal(contained.text.split("\n")[1], "Note: no allergens is \"FISH\", so allergens equals FISH was read as contains.");
  assert.deepEqual(names(RESTAURANT, "menu", [["name", "notEquals", "cơm tấm"]]), ["Trứng ốp la", "Canh khổ qua", "Trà đá", "Cà phê sữa đá"]);
  // A text that no record holds either still matches nothing, with no note.
  const absent = Lookup.run(dishes, {list: "dishes", filters: [{field: "allergens", op: "equals", value: "peanut"}], sortBy: "", order: "smallest first", limit: 0});
  assert.deepEqual(absent.names, []);
  assert.doesNotMatch(absent.text, /Note:/);
});

test("a field name written another way is read as the one field it folds to, and says so", () => {
  const result = Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "Category", op: "equals", value: "side"}], sortBy: " PRICE", order: "largest first", limit: 1});
  assert.deepEqual(result.names, ["Canh khổ qua"]);
  assert.equal(result.call.sortBy, "price");
  assert.deepEqual(result.text.split("\n").slice(1, 3), ["Note: the field \"Category\" was read as category.", "Note: the field \" PRICE\" was read as price."]);
  const rooms = indexOf({rooms: ROOMS});
  assert.deepEqual(names(rooms, "rooms", [["rates_amount1", "atMost", 135]]), ["Lantern Room", "Garden Room"]);
  // A name two fields fold to, or none, is still an error.
  const twice = indexOf({items: [{name: "A", unit_price: 1, unitPrice: 2}]});
  assert.equal(Lookup.run(twice, {list: "items", filters: [{field: "UnitPrice", op: "atMost", value: 5}], sortBy: "", order: "smallest first", limit: 0}).ok, false);
  assert.equal(Lookup.run(RESTAURANT, {list: "menu", filters: [], sortBy: "prices", order: "smallest first", limit: 0}).ok, false);
});

test("amount fields filter and sort by the money in a text, and the text shows the text", () => {
  const rooms = indexOf({rooms: ROOMS});
  const cheapest = Lookup.run(rooms, {list: "rooms", filters: [], sortBy: "rates.amount1", order: "smallest first", limit: 1});
  assert.equal(cheapest.text, [
    "Result of nokey_lookup (rooms: by rates.amount1, smallest first; limit 1):",
    "1 record, sorted by rates.amount1, smallest first:",
    "- Lantern Room; sleeps: 3; rates: $125.00 a night, $150.00 on Friday and Saturday nights",
    "Reply from these records only: name the ones that answer the visitor's question, and no record that is not listed here.",
  ].join("\n"));
  assert.equal(Lookup.rowsReply(cheapest), "- Lantern Room: $125.00");
  assert.deepEqual(names(rooms, "rooms", [["rates.amount2", "atMost", 160]]), ["Lantern Room", "Garden Room"]);
  assert.deepEqual(names(rooms, "rooms", [["sleeps", "atLeast", 3]], {sortBy: "rates.amount2", order: "largest first"}), ["Net Loft Suite", "Lantern Room"]);
});

/**
 * Every keyword a schema uses, at any depth.
 *
 * :param schema: The schema.
 * :param found: The keywords so far.
 * :return: The keywords.
 */
function keywordsOf(schema, found = new Set()) {
  for (const [key, value] of Object.entries(schema)) {
    found.add(key);
    const inner = key === "properties" ? Object.values(value) : key === "items" ? [value] : key === "anyOf" ? value : [];
    inner.forEach((item) => keywordsOf(item, found));
  }
  return found;
}

test("the schema is one fixed flat call for every index that holds a list", () => {
  assert.equal(Lookup.schema(new DataIndex()), null);
  const schema = Lookup.schema(RESTAURANT);
  assert.deepEqual(schema, {
    type: "object",
    properties: {
      list: {type: "string"},
      filters: {type: "array", maxItems: 4, items: {
        type: "object",
        properties: {
          field: {type: "string"},
          op: {type: "string", enum: ["equals", "notEquals", "contains", "notContains", "atLeast", "atMost"]},
          value: {anyOf: [{type: "string"}, {type: "number"}]},
        },
        required: ["field", "op", "value"],
        additionalProperties: false,
      }},
      sortBy: {type: "string"},
      order: {type: "string", enum: ["smallest first", "largest first"]},
      limit: {type: "integer", minimum: 0, maximum: 30},
    },
    required: ["list", "filters", "sortBy", "order", "limit"],
    additionalProperties: false,
  });
  // The same text for other lists, so WebLLM reuses the grammar it compiled.
  const rooms = Lookup.schema(indexOf({rooms: ROOMS}));
  assert.equal(JSON.stringify(rooms), JSON.stringify(schema));
  // Each call gives its own copy.
  rooms.properties.limit.maximum = 5;
  assert.equal(Lookup.schema(RESTAURANT).properties.limit.maximum, 30);
  // Every keyword is one that the grammar engine supports.
  const unsupported = [...keywordsOf(schema)].filter((key) => !ToolPrompt.SCHEMA_KEYWORDS.has(key));
  assert.deepEqual(unsupported, []);
});

test("the answer grammar's text stays the same as tool results bring new lists", () => {
  const tools = ToolPrompt.usableTools([{type: "function", function: {name: "website_add_to_cart",
    parameters: {type: "object", properties: {id: {type: "string", enum: ["suon", "tra-da"]}}, required: ["id"]}}}]);
  const index = indexOf({menu: RESTAURANT.list("menu").records});
  const first = JSON.stringify(ToolPrompt.answerSchema(tools, Lookup.schema(index)));
  index.add("website_add_to_cart", {cart: {lines: RESTAURANT.list("cart.lines").records}});
  index.add("website_get_rooms", {rooms: ROOMS});
  assert.equal(index.lists().length, 3);
  assert.equal(JSON.stringify(ToolPrompt.answerSchema(tools, Lookup.schema(index))), first);
});

test("the grammar lets a call name any list or field, and run() answers a wrong one with what exists", () => {
  const result = Lookup.run(RESTAURANT, {list: "menu", filters: [{field: "cost", op: "atMost", value: 9000}], sortBy: "", order: "smallest first", limit: 0});
  assert.equal(result.ok, false);
  assert.match(result.text, /^Error from nokey_lookup: the list menu has no field "cost"\. Its fields are: id \(text\), name \(text\), price \(number\), /);
  // Texts the flat grammar allows for number and boolean fields are read as their values.
  assert.deepEqual(names(RESTAURANT, "menu", [["price", "atMost", "8.000 ₫"]]), ["Trứng ốp la", "Trà đá"]);
  assert.deepEqual(names(RESTAURANT, "menu", [["spicy", "equals", "true"]]), ["Cơm tấm sườn sả ớt"]);
});

test("listsNote names each list with its records and its fields' kinds", () => {
  assert.equal(Lookup.listsNote(RESTAURANT.lists()), [
    "Lists that nokey_lookup can filter and sort:",
    "- menu (9 records): id (text), name (text), price (number), category (choice: \"rice\", \"side\", \"drink\"), spicy (boolean)",
    "- cart.lines (3 records): id (choice: \"suon\", \"tra-da\"), name (choice: \"Cơm tấm sườn\", \"Trà đá\"), person (choice: \"An\", \"Bình\"), "
      + "quantity (number), lineTotal (number)",
    "- cart.people (2 records): person (choice: \"An\", \"Bình\"), subtotal (number)",
  ].join("\n"));
  assert.match(Lookup.listsNote(new DataIndex().listsIn({rooms: ROOMS.slice(0, 1)})),
    /^Lists that nokey_lookup can filter and sort:\n- rooms \(1 record\): .*, rates\.amount1 \(number: amount 1 of rates\), rates\.amount2 \(number: amount 2 of rates\)$/);
  assert.equal(Lookup.listsNote([]), "");
});

test("rowsReply lists the records by name, with their values of the call's number fields", () => {
  const reply = (call) => Lookup.rowsReply(Lookup.run(RESTAURANT, {filters: [], sortBy: "", order: "smallest first", limit: 0, ...call}));
  assert.equal(reply({list: "menu", filters: [{field: "category", op: "notEquals", value: "drink"}], sortBy: "price", limit: 1}), "- Trứng ốp la: 8.000 ₫");
  assert.equal(reply({list: "menu", filters: [{field: "spicy", op: "equals", value: "true"}]}), "- Cơm tấm sườn sả ớt");
  assert.equal(reply({list: "menu", filters: [{field: "category", op: "equals", value: "rice"}, {field: "price", op: "atMost", value: 45000}], sortBy: "price"}),
    "- Cơm tấm chay: 40.000 ₫\n- Cơm tấm sườn: 45.000 ₫");
  // Records with no Record_Name go by their texts.
  assert.equal(reply({list: "cart.people", sortBy: "subtotal", order: "largest first"}), "- An: 48.000 ₫\n- Bình: 6.000 ₫");
  assert.equal(Lookup.rowsReply(Lookup.run(RESTAURANT, {list: "dishes"})), "");
});

test("names holds each Record_Name of the records once, in their order", () => {
  const result = Lookup.run(RESTAURANT, {list: "cart.lines", filters: [], sortBy: "lineTotal", order: "largest first", limit: 0});
  assert.equal(result.rows.length, 3);
  assert.deepEqual(result.names, ["Cơm tấm sườn", "Trà đá"]);
});
