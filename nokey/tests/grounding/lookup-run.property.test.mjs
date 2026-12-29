// Feature: nokey-grounded-answers, Property 6: The lookup returns what a reference lookup returns
//
// For any list of records and any valid lookup call, including calls that match nothing,
// Lookup.run returns the same records in the same order as a reference lookup:
// 1. keep the records that pass every filter, where the equals filters on one field
//    pass a record with any of their values (two could never both pass), and an equals
//    or notEquals on a text field whose text no record has, but some record's text
//    holds, is read as contains or notContains (task 12.2, iteration 4: these two
//    readings changed what these valid calls return; before, they returned no record);
// 2. sort them stably by the sort field, in the chosen direction;
// 3. take the first limit records, and add every later record tied with the last one
//    taken.
// When no record passes, it returns no records and the none-match instruction.
//
// **Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.13**
//
// Run: npm test, or node --test nokey/tests/grounding/lookup-run.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { STYLES, amounts, write, writings } from "./number-styles.mjs";

/**
 * The Vietnamese letters with accents, by the ASCII letter each folds to. With the ASCII
 * letters, and the capitals of both, they are the alphabet of every generated text.
 */
const ACCENTED = {
  a: "àáảãạăằắẳẵặâầấẩẫậ",
  d: "đ",
  e: "èéẻẽẹêềếểễệ",
  i: "ìíỉĩị",
  o: "òóỏõọôồốổỗộơờớởỡợ",
  u: "ùúủũụưừứửữự",
  y: "ỳýỷỹỵ",
};

/**
 * FOLDED gives each letter of the alphabet, small or capital, the ASCII letter it folds
 * to, in lower case. PLAIN gives each letter with accents its ASCII letter in the same
 * case, which writes a text without its accents.
 */
const FOLDED = new Map();
const PLAIN = new Map();
for (const letter of "abcdefghijklmnopqrstuvwxyz") {
  FOLDED.set(letter, letter);
  FOLDED.set(letter.toUpperCase(), letter);
}
for (const [ascii, letters] of Object.entries(ACCENTED)) {
  for (const letter of letters) {
    FOLDED.set(letter, ascii);
    FOLDED.set(letter.toUpperCase(), ascii);
    PLAIN.set(letter, ascii);
    PLAIN.set(letter.toUpperCase(), ascii.toUpperCase());
  }
}

/**
 * The white space of generated texts: the space, the tab, the line break and the
 * no-break space.
 */
const WHITE = [" ", "\t", "\n", "\u00a0"];

/**
 * Fold a text of the alphabet the way the lookup compares texts: each letter becomes its
 * ASCII letter in lower case, and each run of white space one space, with none at the
 * ends. It is written from the rule, for this alphabet only, and not with Lookup.fold.
 *
 * :param text: A text of the alphabet.
 * :return: The folded text.
 */
function fold(text) {
  const chars = [...text].map((char) => (WHITE.includes(char) ? " " : FOLDED.get(char) ?? char));
  return chars.join("").split(" ").filter((word) => word !== "").join(" ");
}

/**
 * Record_Names: a dish and a way of serving it, which makes 64 different names.
 */
const DISHES = ["Cơm tấm", "Bún bò", "Phở gà", "Bánh mì", "Gỏi cuốn", "Chè", "Trà", "Cà phê"];
const SERVINGS = ["sườn", "bì chả", "đặc biệt", "chay", "sữa đá", "nóng", "Huế", "thịt nướng"];
const NAMES = DISHES.flatMap((dish) => SERVINGS.map((serving) => `${dish} ${serving}`));

/**
 * The values of a choice field, the words of a text field, and words that no record
 * holds, for filters that match nothing. None has a digit, so no text holds a number or
 * a Money_Amount, which would make it a number field or give it amount fields.
 */
const CHOICES = ["rice", "side", "drink", "Món chính", "Đồ uống", "Ăn kèm", "Tráng miệng", "Combo"];
const WORDS = ["Cay", "vừa", "ít", "đường", "không", "hành", "thêm", "nước", "mắm", "Ngon", "lắm", "spicy", "mild", "no", "onion", "extra", "sauce", "Đặc", "biệt"];
const ABSENT = ["pizza", "sushi", "kebab", "Bánh xèo"];

/**
 * Ways of writing a text that the lookup reads the same: as it is, in capitals, in small
 * letters, without accents, and with more white space around and between its words.
 */
const VARIANTS = {
  same: (text) => text,
  upper: (text) => text.toUpperCase(),
  lower: (text) => text.toLowerCase(),
  plain: (text) => [...text].map((char) => PLAIN.get(char) ?? char).join(""),
  spaced: (text) => `\u00a0${text.replaceAll(" ", " \t")}\n`,
};
const variants = fc.oneof({arbitrary: fc.constant("same"), weight: 4}, {arbitrary: fc.constantFrom(...Object.keys(VARIANTS)), weight: 1});

/**
 * A field's cell in one record is {value, written}: value is what the lookup compares,
 * or null when the record has none, and written is what the record holds, or undefined
 * for no key. A missing value is no key, null, or a text of white space only.
 */
const missing = fc.constantFrom(undefined, null, "", " ", "\t\n", "\u00a0").map((written) => ({value: null, written: written}));

/**
 * A text cell, whose value is the text as written.
 *
 * :param text: The text.
 * :return: The cell.
 */
function texted(text) {
  return {value: text, written: text};
}

/**
 * The cells of one field in a list's records: a value, or in one record in five a
 * missing value.
 *
 * :param size: How many records the list has.
 * :param present: An arbitrary of the cells with a value.
 * :return: An arbitrary of size cells.
 */
function cellsOf(size, present) {
  return fc.array(fc.oneof({arbitrary: present, weight: 4}, {arbitrary: missing, weight: 1}), {minLength: size, maxLength: size});
}

/**
 * The fields a list may have besides name, each with its type and the arbitrary of its
 * cells. A list's prices are a few amounts, and its sleeps a few small numbers, so
 * records tie when sorted by them.
 *
 * - category: 1 to 4 of CHOICES, sometimes written in another variant.
 * - spicy: a boolean.
 * - price: 1 to 5 amounts, each written as a number or as a text in a supported style,
 *   such as "45.000 ₫", "$1,200.50" or "12,5 EUR".
 * - sleeps: a whole number from 0 to 6.
 * - note: 1 to 6 of WORDS, with white space between them.
 */
const COLUMNS = {
  category: {type: "text", cells: (size) => fc.uniqueArray(fc.constantFrom(...CHOICES), {minLength: 1, maxLength: 4})
    .chain((pool) => cellsOf(size, fc.tuple(fc.constantFrom(...pool), variants).map(([choice, how]) => texted(VARIANTS[how](choice)))))},
  spicy: {type: "boolean", cells: (size) => cellsOf(size, fc.boolean().map((flag) => ({value: flag, written: flag})))},
  price: {type: "number", cells: (size) => fc.array(amounts, {minLength: 1, maxLength: 5}).chain((pool) => cellsOf(size,
    fc.tuple(fc.constantFrom(...pool), fc.oneof(fc.constant(null), ...Object.values(STYLES).map((style) => writings(style))))
      .map(([amount, writing]) => ({value: amount.value, written: writing === null ? amount.value : write(amount, writing)}))))},
  sleeps: {type: "number", cells: (size) => cellsOf(size, fc.integer({min: 0, max: 6}).map((count) => ({value: count, written: count})))},
  note: {type: "text", cells: (size) => cellsOf(size,
    fc.tuple(fc.array(fc.constantFrom(...WORDS), {minLength: 1, maxLength: 6}), fc.constantFrom(...WHITE), variants)
      .map(([words, gap, how]) => texted(VARIANTS[how](words.join(gap)))))},
};

/**
 * Lists of 1 to 40 records, each record with a different name from NAMES and the list
 * with some of COLUMNS' fields. An empty array is no list: the index holds no list for
 * it, so no valid call names it.
 *
 * Each is {name, records, values, types}: records as the site writes them; values, for
 * each record, the value of each field the lookup compares, or null for none; and types,
 * each field's type: "number", "boolean" or "text".
 */
const lists = fc.integer({min: 1, max: 40}).chain((size) => fc.record({
  name: fc.constantFrom("menu", "rooms", "tours"),
  names: fc.shuffledSubarray(NAMES, {minLength: size, maxLength: size}),
  fields: fc.subarray(Object.keys(COLUMNS)),
  cells: fc.record(Object.fromEntries(Object.entries(COLUMNS).map(([field, column]) => [field, column.cells(size)]))),
})).map(({name, names, fields, cells}) => {
  const records = names.map((recordName) => ({name: recordName}));
  const values = names.map((recordName) => ({name: recordName}));
  for (const field of fields) {
    cells[field].forEach((cell, at) => {
      values[at][field] = cell.value;
      if (cell.written !== undefined) {
        records[at][field] = cell.written;
      }
    });
  }
  const types = Object.fromEntries([["name", "text"], ...fields.map((field) => [field, COLUMNS[field].type])]);
  return {name: name, records: records, values: values, types: types};
});

/**
 * Index a list as a site's tool result.
 *
 * :param list: One of lists.
 * :return: {index, held}: the index, and the list as the index holds it.
 */
function indexOf(list) {
  const index = new DataIndex();
  index.add("website_get_state", {[list.name]: list.records});
  return {index: index, held: index.list(list.name)};
}

/**
 * The values a field has in a list's records, where it has one.
 *
 * :param list: One of lists.
 * :param field: The field's name.
 * :return: The values, in the records' order.
 */
function presentIn(list, field) {
  return list.values.map((value) => value[field] ?? null).filter((value) => value !== null);
}

/**
 * Filter texts for a choice or text field: one of its values, or a piece of one, written
 * in any of VARIANTS, so it matches; or a word that no record holds, so it matches
 * nothing. A piece can be empty, and a piece used with equals rarely matches.
 *
 * :param present: The field's values.
 * :return: An arbitrary of the texts.
 */
function textsFor(present) {
  const piece = fc.tuple(fc.constantFrom(...present), fc.nat(), fc.nat()).map(([text, start, length]) => {
    const from = start % (text.length + 1);
    return text.slice(from, from + (length % (text.length - from + 1)));
  });
  return fc.oneof(
    {arbitrary: fc.tuple(fc.oneof(fc.constantFrom(...present), piece), variants).map(([text, how]) => VARIANTS[how](text)), weight: 3},
    {arbitrary: fc.constantFrom(...ABSENT), weight: 1},
  );
}

/**
 * Filters on one field of a list, with the operators and values the grammar gives the
 * field's kind, as the index holds it:
 *
 * - boolean: equals or notEquals with "true" or "false";
 * - number: equals, notEquals, atLeast or atMost with one of the field's values, a
 *   number just past the smallest or the largest, or any amount;
 * - choice: equals or notEquals with one of the field's values, as the grammar's enum
 *   gives them, and contains or notContains with a text from textsFor();
 * - text: each of its operators with a text from textsFor().
 *
 * :param field: The field, as the index holds it.
 * :param present: The field's values in the list's records.
 * :return: An arbitrary of {field, op, value}.
 */
function filtersOn(field, present) {
  const on = (ops, values) => fc.record({field: fc.constant(field.name), op: fc.constantFrom(...ops), value: values});
  if (field.kind === "boolean") {
    return on(["equals", "notEquals"], fc.constantFrom("true", "false"));
  }
  if (field.kind === "number") {
    const past = [Math.min(...present) - 1, Math.max(...present) + 1];
    return on(["equals", "notEquals", "atLeast", "atMost"], fc.oneof(fc.constantFrom(...present), fc.constantFrom(...past), amounts.map((amount) => amount.value)));
  }
  if (field.kind === "choice") {
    return fc.oneof(on(["equals", "notEquals"], fc.constantFrom(...field.values)), on(["contains", "notContains"], textsFor(present)));
  }
  return on(["equals", "notEquals", "contains", "notContains"], textsFor(present));
}

/**
 * A list and a valid call on it, made from the fields and kinds the index gives the
 * list: 0 to 3 filters, a sortBy of "" or, twice as often, a number field, either
 * direction, and a limit from 0 to 30, often a small one, so the limit cuts and ties
 * occur.
 */
const cases = lists.chain((list) => {
  const fields = indexOf(list).held.fields.filter((field) => Object.hasOwn(list.types, field.name));
  const sorts = fields.filter((field) => field.kind === "number").map((field) => field.name);
  return fc.record({
    list: fc.constant(list.name),
    filters: fc.array(fc.oneof(...fields.map((field) => filtersOn(field, presentIn(list, field.name)))), {maxLength: 3}),
    sortBy: sorts.length === 0 ? fc.constant("") : fc.oneof({arbitrary: fc.constant(""), weight: 1}, {arbitrary: fc.constantFrom(...sorts), weight: 2}),
    order: fc.constantFrom("smallest first", "largest first"),
    limit: fc.oneof(fc.integer({min: 0, max: 30}), fc.integer({min: 1, max: 4})),
  }).map((call) => ({list: list, call: call}));
});

/**
 * Tell whether a value passes a filter, by the rules: numbers and booleans compare as
 * they are, and texts once folded. A missing value fails equals, contains, atLeast and
 * atMost, and each "not" is the opposite of its test.
 *
 * :param type: The field's type: "number", "boolean" or "text".
 * :param have: The record's value, or null when it has none.
 * :param filter: {op, value}, as the call gives it.
 * :return: True when the value passes.
 */
function passes(type, have, {op, value}) {
  if (op === "notEquals" || op === "notContains") {
    return !passes(type, have, {op: op === "notEquals" ? "equals" : "contains", value: value});
  }
  if (have === null) {
    return false;
  }
  if (op === "equals") {
    return type === "number" ? have === value : type === "boolean" ? have === (value === "true") : fold(have) === fold(value);
  }
  if (op === "contains") {
    return fold(have).includes(fold(value));
  }
  return op === "atLeast" ? have >= value : have <= value;
}

/**
 * The reference lookup, written from Property 6's three steps over the generator's
 * values, without lookup.js.
 *
 * The sort takes the distinct numbers in the chosen direction, and for each the records
 * that have it, in the list's order, then the records with none: so it is stable, and
 * records with no number go last either way.
 *
 * :param list: One of lists.
 * :param call: A call on it.
 * :return: The positions of the records returned, in their order.
 */
function reference(list, call) {
  const valueOf = (at, field) => list.values[at][field] ?? null;
  // 1. Keep the records that pass every filter: equals filters on one field as one test
  // that any of them passes, and a text equals that no record's text is, but some holds,
  // read as contained.
  const filters = call.filters.map((filter) => {
    const texts = presentIn(list, filter.field).filter((have) => typeof have === "string");
    const want = fold(String(filter.value));
    const contained = list.types[filter.field] === "text" && ["equals", "notEquals"].includes(filter.op) && want !== ""
      && !texts.some((have) => fold(have) === want) && texts.some((have) => fold(have).includes(want));
    return {...filter, op: contained ? (filter.op === "equals" ? "contains" : "notContains") : filter.op, given: filter.op};
  });
  const tests = [];
  for (const filter of filters) {
    const same = filter.given === "equals" ? tests.find((group) => group[0].given === "equals" && group[0].field === filter.field) : undefined;
    if (same === undefined) {
      tests.push([filter]);
    } else {
      same.push(filter);
    }
  }
  const kept = list.values.map((_, at) => at)
    .filter((at) => tests.every((group) => group.some((filter) => passes(list.types[filter.field], valueOf(at, filter.field), filter))));
  if (call.sortBy === "") {
    // With no sort field, nothing ties.
    return call.limit === 0 ? kept : kept.slice(0, call.limit);
  }
  // 2. Sort them stably by the sort field, in the chosen direction.
  const numbers = [...new Set(kept.map((at) => valueOf(at, call.sortBy)).filter((number) => number !== null))]
    .sort((a, b) => (call.order === "largest first" ? b - a : a - b));
  const sorted = [...numbers, null].flatMap((number) => kept.filter((at) => valueOf(at, call.sortBy) === number));
  // 3. Take the first limit records, and add every later record tied with the last one.
  if (call.limit === 0 || sorted.length <= call.limit) {
    return sorted;
  }
  const last = valueOf(sorted[call.limit - 1], call.sortBy);
  return [...sorted.slice(0, call.limit), ...sorted.slice(call.limit).filter((at) => valueOf(at, call.sortBy) === last)];
}

test("run returns the records of a reference lookup, in its order, and says when none match", async () => {
  // fold() is exact for every generated text: each character is in its alphabet.
  const texts = [...NAMES, ...CHOICES, ...WORDS, ...ABSENT].flatMap((text) => Object.values(VARIANTS).map((variant) => variant(text)));
  assert.deepEqual([...new Set(texts.join(""))].filter((char) => !FOLDED.has(char) && !WHITE.includes(char)), []);
  assert.match(Lookup.NONE_MATCH, /none match/);
  const seen = {cases: 0, none: 0, tied: 0};
  await fc.assert(
    fc.property(cases, ({list, call}) => {
      const {index, held} = indexOf(list);
      // The index reads each field with a value with the generator's type: a number, a
      // boolean, or a choice or text for a text.
      const kinds = held.fields.map((field) => `${field.name}: ${field.kind === "choice" ? "text" : field.kind}`).sort();
      const types = Object.keys(list.types).filter((field) => presentIn(list, field).length > 0).map((field) => `${field}: ${list.types[field]}`).sort();
      assert.deepEqual(kinds, types, "the index's fields");
      const result = Lookup.run(index, call);
      assert.equal(result.ok, true, result.text);
      const expected = reference(list, call);
      const context = `${JSON.stringify(call)}\n${result.text}`;
      assert.deepEqual(result.rows.map((row) => held.records.indexOf(row)), expected, `the records' positions for ${context}`);
      assert.deepEqual(result.names, expected.map((at) => list.values[at].name), `the names for ${context}`);
      assert.equal(result.text.endsWith(`\n${Lookup.NONE_MATCH}`), expected.length === 0, `the none-match line for ${context}`);
      seen.cases += 1;
      seen.none += expected.length === 0 ? 1 : 0;
      seen.tied += call.limit > 0 && expected.length > call.limit ? 1 : 0;
    }),
    {numRuns: 100},
  );
  // Some calls matched nothing, and some kept records tied past the limit.
  assert.ok(seen.none > 0 && seen.tied > 0, JSON.stringify(seen));
});
