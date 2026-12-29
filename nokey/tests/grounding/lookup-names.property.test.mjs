// Feature: nokey-grounded-answers, Property 9: Unknown names get an error that lists what exists
//
// For any index and any list or field name it does not hold, Lookup.run returns ok:
// false with a text that names every list, or every field of the named list.
//
// **Validates: Requirements 3.12**
//
// The generators build an index of 0 to 6 lists, each from its own add(), under a wrapper
// key or not, as parsed JSON or as text. A list's name has one or two parts, such as
// "menu" or "cart.lines", and some parts have Vietnamese letters. Its records have up to
// 5 fields of one kind each: numbers and prices, booleans, choices, long texts, money in
// a text, which brings amount fields such as "rates.amount1", and nested objects, which
// bring fields such as "fares.adult". Some indexes also held a list that an empty array
// then removed.
//
// A call names an unknown list, or a held list with an unknown field in one of its
// filters or in sortBy, among valid filters. The unknown name is a fresh one, a near miss
// of a held name ("menus", "result.menu", "cart" for "cart.lines", "rates.amount3" for
// a text with two amounts), a name held as something else (a field as a list, a field of
// another list, a list as a field), the removed list, or "". The unknown name differs
// from every held name even after Lookup.fold(), and, for a field, has the
// LookupSchema.nameKey() of no field of the list, since run() reads a field name written
// another way as the one field with its key (task 12.2, iteration 4).
//
// A text names a name when the name is one of its whole tokens: a run of letters, marks,
// digits, "_" and "-", where a "." between two runs joins them. So "menu" is not found in
// "menus", "cart.menu" or "menu.items", and a full stop after a name ends it. No generated
// name is a word of the errors' wording or of a record's value, list and field names
// share no word, and the error quotes the unknown name as one token, so a held name found
// in the text is one the text lists.
//
// Run: npm test, or node --test nokey/tests/grounding/lookup-names.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { LookupSchema } from "../../src/grounding/lookup-schema.js";

/**
 * The words of list names, of field names, of the fields of nested objects, and of fresh
 * unknown names. No two fold to the same text.
 */
const LIST_WORDS = ["menu", "rooms", "tours", "cart", "lines", "people", "slots", "zones", "thực_đơn", "phòng", "món_ăn", "khu-vực"];
const FIELD_WORDS = [
  "id", "name", "price", "category", "spicy", "sleeps", "rates", "note", "minAge", "unit_price", "seat-count", "fares",
  "giá", "loại", "sức_chứa", "ghi_chú", "đồ_uống",
];
const NESTED_WORDS = ["adult", "child", "người_lớn", "trẻ_em"];
const UNKNOWN_WORDS = ["dishes", "menus", "bookings", "cost", "rating", "khuyến_mãi", "đánh_giá", "giá_tiền", "phòng_đôi"];

/**
 * The values of fields: choices; long texts, which make text fields; prices; and money in
 * a text. The last money text holds four amounts, one past the three amount fields kept.
 */
const CHOICES = ["rice", "side", "drink", "nóng", "lạnh"];
const LONG_TEXTS = [
  "Dogs on a lead are welcome in the garden, but not in the dining room.",
  "Bring a warm jacket: the deck gets cold and windy soon after sunset.",
  "Mở cửa từ 7 giờ sáng đến 9 giờ tối mỗi ngày, trừ ba ngày Tết Nguyên Đán.",
];
const PRICES = ["45.000 ₫", "8.000 ₫", "$12.50", "1 200", "20 EUR"];
const MONEY_TEXTS = [
  "$145.00 a night, $175.00 on weekends", "Adults $38.00, children $22.00", "45.000 ₫, thêm trứng 8.000 ₫", "from 20 EUR",
  "$10.00, $20.00, $30.00 or $40.00",
];

/**
 * The words that the errors write besides names: their wording, the kinds of fields and
 * an amount field's description, as LookupSchema writes them.
 */
const WORDING = "Error from nokey_lookup: there is no list. The lists are: Use one of these names. The site's data has brought no list yet. "
  + "The list has no field. Its fields are: it has no fields, so use no filters and a sortBy of. Number, choice, text, boolean: amount 1 of.";

/**
 * A whole token of a text, as the notes at the top define it.
 */
const TOKEN = /[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)*/gu;

/**
 * Give the names that a text does not name as whole tokens.
 *
 * :param text: The text, such as an error.
 * :param names: The names it must name.
 * :return: The names it lacks, in their order.
 */
function unnamed(text, names) {
  const tokens = new Set(text.match(TOKEN) ?? []);
  return names.filter((name) => !tokens.has(name));
}

/**
 * The Demo_Site's menu, as lookup.test.mjs indexes it, and a cart with one line and one
 * person, which bring the lists cart.lines and cart.people.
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
const CART = {lines: [{id: "tra-da", name: "Trà đá", person: "An", quantity: 1}], people: [{person: "An", subtotal: "3.000 ₫"}]};

test("each error for an unknown name is the text lookup.test.mjs expects, and names its lists or fields as whole tokens", () => {
  const index = new DataIndex();
  index.add("website_get_state", {menu: MENU, cart: CART});
  const call = {filters: [], sortBy: "", order: "smallest first", limit: 0};
  const listError = Lookup.run(index, {...call, list: "dishes"}).text;
  assert.equal(listError, "Error from nokey_lookup: there is no list \"dishes\". The lists are: menu, cart.lines, cart.people. Use one of these names.");
  assert.deepEqual(unnamed(listError, ["menu", "cart.lines", "cart.people"]), []);
  const fieldError = "Error from nokey_lookup: the list menu has no field \"cost\". Its fields are: id (text), name (text), price (number), "
    + "category (choice: \"rice\", \"side\", \"drink\"), spicy (boolean). Use one of these names.";
  assert.equal(Lookup.run(index, {...call, list: "menu", filters: [{field: "cost", op: "atMost", value: 9}]}).text, fieldError);
  assert.equal(Lookup.run(index, {...call, list: "menu", sortBy: "cost"}).text, fieldError);
  assert.deepEqual(unnamed(fieldError, ["id", "name", "price", "category", "spicy"]), []);
  assert.equal(Lookup.run(new DataIndex(), {...call, list: "menu"}).text,
    "Error from nokey_lookup: there is no list \"menu\": the site's data has brought no list yet.");
  // A name inside a longer name is not found, and a full stop after a name ends it.
  assert.deepEqual(unnamed("there is no list \"menus\", \"cart.menu\" or \"menu.items\".", ["menu"]), ["menu"]);
  assert.deepEqual(unnamed("The lists are: cart.lines, thực_đơn.", ["cart", "lines", "cart.lines", "thực_đơn"]), ["cart", "lines"]);
});

/**
 * The values of each kind of field: numbers and prices, booleans, choices, long texts,
 * money in a text, and nested objects of prices.
 */
const KINDS = {
  number: fc.oneof(fc.integer({min: 0, max: 300000}), fc.constantFrom(...PRICES)),
  boolean: fc.boolean(),
  choice: fc.constantFrom(...CHOICES),
  text: fc.constantFrom(...LONG_TEXTS),
  money: fc.constantFrom(...MONEY_TEXTS),
  nested: fc.uniqueArray(fc.tuple(fc.constantFrom(...NESTED_WORDS), fc.constantFrom(...PRICES)), {selector: ([key]) => key, minLength: 1, maxLength: 2})
    .map((entries) => Object.fromEntries(entries)),
};

/**
 * The records of a list: one to five, with the same fields, each of one kind. A value is
 * null now and then, and a list may have no fields at all.
 */
const records = fc.uniqueArray(fc.tuple(fc.constantFrom(...FIELD_WORDS), fc.constantFrom(...Object.keys(KINDS))), {selector: ([key]) => key, maxLength: 5})
  .chain((fields) => fc.array(fc.tuple(...fields.map(([, kind]) => fc.option(KINDS[kind], {freq: 8}))), {minLength: 1, maxLength: 5})
    .map((rows) => rows.map((values) => Object.fromEntries(fields.map(([key], at) => [key, values[at]])))));

/**
 * A list for one add(): its name's parts, the wrapper key around it, if any, whether
 * add() gets the value's JSON text, and its records.
 */
const listSpecs = fc.record({
  path: fc.array(fc.constantFrom(...LIST_WORDS), {minLength: 1, maxLength: 2}),
  wrapper: fc.constantFrom(null, "result", "data"),
  asText: fc.boolean(),
  records: records,
}).map((list) => ({...list, name: list.path.join(".")}));

/**
 * An index: up to 7 lists with distinct names, of which the last is removed when removes
 * is true, or when there are 7, and whether a value with no list is added too.
 */
const indexSpecs = fc.record({
  lists: fc.uniqueArray(listSpecs, {selector: (list) => list.name, maxLength: 7}),
  removes: fc.boolean(),
  noise: fc.boolean(),
});

/**
 * A call: which unknown name it uses (kind), the held list it names or writes its valid
 * filters for (target), the pick among the unknown names, fresh unknown names, seeds of
 * the valid filters and the sortBy, where the unknown filter goes, and its op and value.
 */
const OPS = ["equals", "notEquals", "contains", "notContains", "atLeast", "atMost"];
const callSpecs = fc.record({
  kind: fc.constantFrom("list", "filter", "sortBy"),
  target: fc.nat(),
  pick: fc.nat(),
  fresh: fc.array(
    fc.tuple(fc.constantFrom(...UNKNOWN_WORDS), fc.option(fc.constantFrom(...LIST_WORDS, ...FIELD_WORDS)), fc.boolean())
      .map(([word, other, first]) => (other === null ? word : first ? `${word}.${other}` : `${other}.${word}`)),
    {minLength: 1, maxLength: 2},
  ),
  filters: fc.array(fc.record({field: fc.nat(), op: fc.nat(), value: fc.nat()}), {maxLength: 3}),
  sort: fc.nat(),
  at: fc.nat(),
  op: fc.constantFrom(...OPS),
  value: fc.oneof(fc.integer({min: 0, max: 100000}), fc.constantFrom(...CHOICES)),
  order: fc.constantFrom("smallest first", "largest first"),
  limit: fc.integer({min: 0, max: 40}),
});

/**
 * Build an index as a spec says: the removed list first, then each held list by its own
 * add(), then a value with no list when noise is true, and last an empty array where the
 * removed list was, as an emptied cart does.
 *
 * :param spec: The index, as indexSpecs gives it.
 * :return: {index, held, removed}: the index; the names of the lists it should hold, in
 *   order; and the removed list's name, or null.
 */
function build({lists, removes, noise}) {
  const removed = (removes || lists.length === 7) && lists.length > 0 ? lists[lists.length - 1] : null;
  const held = removed === null ? lists : lists.slice(0, -1);
  const index = new DataIndex();
  const add = (list, items) => {
    const nested = list.path.reduceRight((inner, key) => ({[key]: inner}), items);
    const value = list.wrapper === null ? nested : {[list.wrapper]: nested};
    index.add("website_get_state", list.asText ? JSON.stringify(value) : value);
  };
  if (removed !== null) {
    add(removed, removed.records);
  }
  held.forEach((list) => add(list, list.records));
  if (noise) {
    index.add("website_get_hours", {hours: "7:00–21:00", open: true});
  }
  if (removed !== null) {
    add(removed, []);
  }
  return {index: index, held: held.map((list) => list.name), removed: removed?.name ?? null};
}

/**
 * Make a valid filter on a field from a seed: an op that the field's kind takes, and a
 * value it compares, as the design's table of operators gives them.
 *
 * :param field: A field of the call's list.
 * :param seed: {op, value}, natural numbers.
 * :return: The filter, {field, op, value}.
 */
function validFilter(field, {op, value}) {
  const ops = {boolean: OPS.slice(0, 2), choice: OPS.slice(0, 4), text: OPS.slice(0, 4), number: [...OPS.slice(0, 2), ...OPS.slice(4)]}[field.kind];
  const chosen = ops[op % ops.length];
  if (field.kind === "number") {
    return {field: field.name, op: chosen, value: value % 300000};
  }
  if (field.kind === "boolean") {
    return {field: field.name, op: chosen, value: value % 2 === 0 ? "true" : "false"};
  }
  const texts = field.kind === "choice" && OPS.slice(0, 2).includes(chosen) ? field.values : CHOICES;
  return {field: field.name, op: chosen, value: texts[value % texts.length]};
}

/**
 * Keep the names that fold to no held name, as Lookup.fold() folds case, accents, "đ"
 * and white space.
 *
 * :param names: The candidates.
 * :param held: The names held.
 * :return: The candidates kept, in order.
 */
function absent(names, held) {
  const folded = new Set(held.map((name) => Lookup.fold(name)));
  return names.filter((name) => !folded.has(Lookup.fold(name)));
}

/**
 * Give a dotted name without its last part: "cart" for "cart.lines", "" for "menu".
 *
 * :param name: The name.
 * :return: The parent.
 */
function parent(name) {
  return name.split(".").slice(0, -1).join(".");
}

/**
 * Give the unknown list names a call may use: fresh names, near misses of the held
 * names, every field name, the removed list and "", without those held.
 *
 * :param index: The index.
 * :param removed: The removed list's name, or null.
 * :param fresh: Fresh names.
 * :return: The names.
 */
function unknownLists(index, removed, fresh) {
  const names = index.lists().map((list) => list.name);
  const near = names.flatMap((name) => [`${name}s`, `result.${name}`, `data.${name}`, `${name}.items`, parent(name)]);
  const fields = index.lists().flatMap((list) => list.fields.map((field) => field.name));
  return absent([...fresh, ...near, ...fields, ...(removed === null ? [] : [removed]), ""], names);
}

/**
 * Give the unknown field names a call on a list may use: fresh names; near misses of
 * the list's fields, such as "prices" for "price", "price.amount1" for a number field,
 * "rates.amount3" for "rates.amount2" and "fares" for "fares.adult"; the names of every
 * list and of every list's fields; and "" in a filter. Those the list holds are left out.
 *
 * :param index: The index.
 * :param list: The call's list.
 * :param fresh: Fresh names.
 * :param inFilter: True for a filter's field, false for sortBy, where "" keeps the order.
 * :return: The names.
 */
function unknownFields(index, list, fresh, inFilter) {
  const near = list.fields.flatMap((field) => (field.from === undefined
    ? [`${field.name}s`, `${field.name}.amount1`, parent(field.name)]
    : [`${field.name}s`, `${field.from}.amount${field.position + 1}`]));
  const others = index.lists().flatMap((other) => [other.name, ...other.fields.map((field) => field.name)]);
  const names = absent([...fresh, ...near, ...others, ""], list.fields.map((field) => field.name));
  // Since task 12.2, iteration 4, a name with the LookupSchema.nameKey() of one field,
  // such as "Price" or "rates_amount1", is that field, so it is not unknown.
  const keys = new Set(list.fields.map((field) => LookupSchema.nameKey(field.name)));
  return names.filter((name) => (inFilter || name !== "") && (name === "" || !keys.has(LookupSchema.nameKey(name))));
}

test("an unknown list or field gives an error that names every list, or every field of the named list", async () => {
  // The notes' assumptions: the words fold apart, and none is a word of the errors or of a value.
  const words = [...LIST_WORDS, ...FIELD_WORDS, ...NESTED_WORDS, ...UNKNOWN_WORDS];
  assert.deepEqual(words.filter((word, at) => absent([word], words.slice(0, at)).length === 0), []);
  const others = [WORDING, ...CHOICES, ...LONG_TEXTS, ...PRICES, ...MONEY_TEXTS].flatMap((text) => text.match(TOKEN));
  assert.deepEqual(words.filter((word) => absent([word], others).length === 0), []);
  const seen = {empty: 0, removed: 0, list: 0, filter: 0, sortBy: 0, dotted: 0, amounts: 0, vietnamese: 0};
  await fc.assert(
    fc.property(indexSpecs, callSpecs, (spec, call) => {
      const {index, held, removed} = build(spec);
      assert.deepEqual(index.lists().map((list) => list.name), held);
      const target = held.length === 0 ? null : index.lists()[call.target % held.length];
      const kind = target === null ? "list" : call.kind;
      const valid = target === null || target.fields.length === 0
        ? []
        : call.filters.map((seed) => validFilter(target.fields[seed.field % target.fields.length], seed));
      const numbers = target === null ? [] : target.fields.filter((field) => field.kind === "number");
      const unknowns = kind === "list" ? unknownLists(index, removed, call.fresh) : unknownFields(index, target, call.fresh, kind === "filter");
      assert.ok(unknowns.length > 0, "a fresh name is always unknown");
      const unknown = unknowns[call.pick % unknowns.length];
      const args = {
        list: kind === "list" ? unknown : target.name,
        filters: kind === "filter" ? valid.toSpliced(call.at % (valid.length + 1), 0, {field: unknown, op: call.op, value: call.value}) : valid,
        sortBy: kind === "sortBy" ? unknown : numbers.length === 0 || call.sort % 3 === 0 ? "" : numbers[call.sort % numbers.length].name,
        order: call.order,
        limit: call.limit,
      };
      const expected = kind === "list" ? held : target.fields.map((field) => field.name);
      const result = Lookup.run(index, args);
      const where = `Call ${JSON.stringify(args)} on ${JSON.stringify(index.summary().lists)} gave:\n${result.text}`;
      assert.equal(result.ok, false, where);
      assert.deepEqual(result.rows, [], where);
      assert.deepEqual(result.names, [], where);
      assert.deepEqual(unnamed(result.text, expected), [], where);
      seen.empty += Number(held.length === 0);
      seen.removed += Number(removed !== null);
      seen[kind] += 1;
      seen.dotted += Number(expected.some((name) => name.includes(".")));
      seen.amounts += Number(kind !== "list" && target.fields.some((field) => field.from !== undefined));
      seen.vietnamese += Number(expected.some((name) => /[^\x00-\x7f]/.test(name)));
    }),
    {numRuns: 100},
  );
  // The generators reach every case that the notes name.
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
