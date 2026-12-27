// Feature: nokey-grounded-answers, Property 3: Every list of records in a tool result is indexed
//
// For any JSON value with arrays of plain objects at any depth, after DataIndex.add the
// index holds one list per such array, within the limits, named by its path without
// wrapper keys and holding every record of the array.
//
// **Validates: Requirements 3.1**
//
// The generators build each value from a tree that knows where its lists are, so the
// test never has to decide which arrays are lists:
//
// - A list is an array of one or more records that the tree places as a list.
// - Every other array holds at least one item that is not a plain object: a scalar, an
//   array of scalars, an empty array, a list, or another such array.
// - Records hold nested objects and arrays, arrays of objects among them, which stay
//   part of the record (RecordFields.flat), so no list comes from inside a record.
//
// Run: npm test, or node --test nokey/tests/grounding/data-index-lists.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { RecordFields } from "../../src/grounding/record-fields.js";

/**
 * The design's limits and names: the most lists a value brings and the index holds, the
 * most records a list holds, the keys that only wrap a result, and the name of a list
 * that neither its path nor its source names.
 */
const MAX_LISTS = 12;
const MAX_RECORDS = 200;
const WRAPPERS = ["result", "data"];
const UNNAMED = "records";

/**
 * Texts as sites write them: names, rules and choices, prices in the supported styles,
 * numbers as text, white space only, and texts that look like JSON.
 */
const TEXTS = [
  "Cơm tấm sườn", "Trà đá", "Garden Room", "Seal Rocks Cruise", "Margherita", "rice", "drink", "Harbor",
  "Dogs welcome.", "No pets, but assistance dogs are welcome.", "Vegan · No fish sauce",
  "45.000\u00a0₫", "$145.00 a night, $175.00 on Friday and Saturday nights", "Adults $38.00, children $22.00", "12,50 €", "20 EUR",
  "1 200", "3", "", "  ", "[{\"name\": \"Trà đá\"}]", "{\"rooms\": []}",
];

/**
 * Scalars: texts, whole and decimal numbers, booleans and null.
 */
const scalars = fc.oneof(
  {arbitrary: fc.constantFrom(...TEXTS), weight: 4},
  {arbitrary: fc.integer({min: -1000, max: 300000}), weight: 2},
  {arbitrary: fc.integer({min: 0, max: 100000}).map((cents) => cents / 100), weight: 1},
  {arbitrary: fc.boolean(), weight: 1},
  {arbitrary: fc.constant(null), weight: 1},
);

/**
 * Plain objects with unique keys, in the order the keys come.
 *
 * :param keys: The keys to choose from.
 * :param values: The arbitrary of the values.
 * :param maxLength: The most keys.
 * :return: The arbitrary of the objects.
 */
function objects(keys, values, maxLength) {
  return fc.uniqueArray(fc.tuple(fc.constantFrom(...keys), values), {selector: ([key]) => key, maxLength: maxLength})
    .map((entries) => Object.fromEntries(entries));
}

/**
 * The value of a record's field: mostly a scalar, else a nested object, an array of
 * scalars, possibly empty, or an array of objects, such as a tour's times.
 */
const fieldValues = fc.oneof(
  {arbitrary: scalars, weight: 8},
  {arbitrary: objects(["adult", "child", "time", "data"], scalars, 3), weight: 1},
  {arbitrary: fc.array(scalars, {maxLength: 3}), weight: 1},
  {arbitrary: fc.array(objects(["time", "seats", "name"], scalars, 3), {minLength: 1, maxLength: 3}), weight: 1},
);

/**
 * The keys of records. Wrapper keys among them are plain fields inside a record.
 */
const RECORD_KEYS = ["id", "name", "title", "label", "price", "category", "spicy", "sleeps", "rates", "note", "times", "prices", "tags", "result", "data"];

/**
 * Records with mixed values, and the records of a list: one to four of them.
 */
const records = objects(RECORD_KEYS, fieldValues, 5);
const shortLists = fc.array(records, {minLength: 1, maxLength: 4});

/**
 * Lists near and past MAX_RECORDS: copies of one record, numbered by a field n.
 */
const longLists = fc.tuple(fc.integer({min: MAX_RECORDS - 5, max: MAX_RECORDS + 40}), records)
  .map(([length, record]) => Array.from({length: length}, (_, number) => ({...record, n: number})));

/**
 * Trees of values that know their lists. A node is one of:
 *
 * - {list: records}: a list;
 * - {object: [[key, node]]}: a plain object, with unique keys;
 * - {array: [node]}: an array that is no list, since at least one of its items is not an
 *   object node: when all are, a text is added after them;
 * - {leaf: value}: a scalar, an array of one to three scalars, or an empty array.
 *
 * :param keys: The keys of the objects outside records, wrapper keys among them.
 * :param lists: The arbitrary of the lists' records. When it gives no records, the
 *   node is an empty array, in the places where lists go.
 * :param maxDepth: The most levels of nodes under the top one.
 * :return: The arbitrary of the trees: an object, an array or a list at the top.
 */
function trees(keys, lists, maxDepth) {
  const leaves = fc.oneof(
    {arbitrary: scalars, weight: 2},
    {arbitrary: fc.array(scalars, {minLength: 1, maxLength: 3}), weight: 1},
    {arbitrary: fc.constant([]), weight: 1},
  ).map((leaf) => ({leaf: leaf}));
  const placed = lists.map((list) => (list.length > 0 ? {list: list} : {leaf: list}));
  const tree = fc.letrec((tie) => ({
    node: fc.oneof(
      {maxDepth: maxDepth, depthSize: "small", depthIdentifier: `data-index-tree-${maxDepth}`},
      fc.oneof({arbitrary: placed, weight: 2}, {arbitrary: leaves, weight: 1}),
      {arbitrary: tie("object"), weight: 2},
      {arbitrary: tie("array"), weight: 1},
    ),
    object: fc.uniqueArray(fc.tuple(fc.constantFrom(...keys), tie("node")), {selector: ([key]) => key, maxLength: 4})
      .map((entries) => ({object: entries})),
    array: fc.array(tie("node"), {minLength: 1, maxLength: 3})
      .map((items) => ({array: items.every((item) => "object" in item) ? [...items, {leaf: "and more"}] : items})),
  }));
  return fc.oneof({arbitrary: tree.object, weight: 4}, {arbitrary: tree.array, weight: 1}, {arbitrary: placed, weight: 1});
}

/**
 * Build a tree's value, and find where its lists and its empty arrays are.
 *
 * :param tree: The tree.
 * :return: {value, lists, empties}: the JSON value; {path, items} for each list, in the
 *   order of a depth-first walk that takes an object's keys in order; and the path of
 *   each empty array outside the lists. A path holds keys and array indexes, as texts.
 */
function built(tree) {
  const lists = [];
  const empties = [];
  const build = (node, path) => {
    if ("list" in node) {
      lists.push({path: path, items: node.list});
      return node.list;
    }
    if ("object" in node) {
      return Object.fromEntries(node.object.map(([key, item]) => [key, build(item, [...path, key])]));
    }
    if ("array" in node) {
      return node.array.map((item, at) => build(item, [...path, String(at)]));
    }
    if (Array.isArray(node.leaf) && node.leaf.length === 0) {
      empties.push(path);
    }
    return node.leaf;
  };
  return {value: build(tree, []), lists: lists, empties: empties};
}

/**
 * Give the parts of a path that a name keeps: all but the wrapper keys.
 *
 * :param path: The path.
 * :return: The parts kept.
 */
function kept(path) {
  return path.filter((part) => !WRAPPERS.includes(part));
}

/**
 * Name a list, or an empty array, by its path: the parts kept, joined with "."; when
 * there are none, the source, or UNNAMED when the source is "".
 *
 * :param path: The path.
 * :param source: The source of the value.
 * :return: The name.
 */
function nameOf(path, source) {
  return kept(path).length > 0 ? kept(path).join(".") : source || UNNAMED;
}

/**
 * Give the lists a value brings, as DataIndex's notes give them: of two lists with one
 * name, the later one, in its own place; the shallowest first, by the parts of the path
 * the name keeps, then in the value's order; at most MAX_LISTS, each with the flat
 * copies of its first MAX_RECORDS records.
 *
 * :param lists: The value's lists, as built() finds them.
 * :param source: The source of the value.
 * :return: [{name, source, records}].
 */
function bringing(lists, source) {
  const named = lists.map((list) => ({...list, name: nameOf(list.path, source), depth: kept(list.path).length}));
  return named
    .filter((list, at) => !named.slice(at + 1).some((later) => later.name === list.name))
    .sort((a, b) => a.depth - b.depth)
    .slice(0, MAX_LISTS)
    .map((list) => ({name: list.name, source: source, records: list.items.slice(0, MAX_RECORDS).map((item) => RecordFields.flat(item))}));
}

/**
 * Show a list by what Property 3 is about: its name, its source and its records.
 *
 * :param list: A list of the index, or one that bringing() gives.
 * :return: {name, source, records}.
 */
function view(list) {
  return {name: list.name, source: list.source, records: list.records};
}

/**
 * Pass a value to add() as parsed JSON or as a tool result's text.
 *
 * :param value: The value.
 * :param asText: Whether to pass its JSON text.
 * :return: What add() takes.
 */
function passed(value, asText) {
  return asText ? JSON.stringify(value) : value;
}

/**
 * The keys of the objects outside records in the main property: ordinary names and the
 * wrapper keys. No key holds "." or is only digits, so two paths share a name only when
 * they differ in wrapper keys alone.
 */
const KEYS = ["menu", "rooms", "tours", "cart", "lines", "people", "extras", "days", "slots", "zones", "pages", "links", "items", "times", ...WRAPPERS];

test("add indexes every list of records in a value, named by its path without the wrapper keys", async () => {
  // The lists of one value have distinct names here; the next test covers names shared.
  const cases = fc.record({tree: trees(KEYS, shortLists, 4), source: fc.constantFrom("website_get_state", ""), asText: fc.boolean()})
    .filter(({tree, source}) => {
      const names = built(tree).lists.map((list) => nameOf(list.path, source));
      return new Set(names).size === names.length;
    });
  await fc.assert(
    fc.property(cases, ({tree, source, asText}) => {
      const {value, lists} = built(tree);
      const index = new DataIndex();
      const returned = index.add(source, passed(value, asText));
      const expected = bringing(lists, source);
      assert.equal(expected.length, Math.min(lists.length, MAX_LISTS));
      assert.deepEqual(index.lists().map(view), expected, `In ${JSON.stringify(value)}`);
      assert.deepEqual(returned, index.lists());
      assert.equal(index.isEmpty(), lists.length === 0);
    }),
    {numRuns: 100},
  );
});

/**
 * Where a wide value puts each of its lists, under its own key: at that key, under a
 * wrapper, one level deeper, or three levels deeper with a wrapper on the way. Under an
 * ordinary key, the names keep one, one, two and three parts of these paths.
 */
const SHAPES = [
  (node) => node,
  (node) => ({object: [["data", node]]}),
  (node) => ({object: [["inner", node]]}),
  (node) => ({object: [["result", {object: [["inner", {object: [["deep", node]]}]]}]]}),
];

/**
 * Values with more lists than MAX_LISTS, at several depths. A few of their keys are
 * names that other values use too; the others are "list0", "list1" and so on.
 */
const wide = fc.array(
  fc.tuple(fc.oneof({arbitrary: fc.constant(null), weight: 3}, fc.constantFrom("menu", "rooms", "lines", "result")), fc.constantFrom(...SHAPES), shortLists),
  {minLength: MAX_LISTS + 1, maxLength: MAX_LISTS + 8},
).map((entries) => {
  const used = new Set();
  return {object: entries.map(([shared, shape, list], at) => {
    const key = shared !== null && !used.has(shared) ? shared : `list${at}`;
    used.add(key);
    return [key, shape({list: list})];
  })};
});

/**
 * Values that hold only empty arrays, as an emptied cart does: at a shared key, or under
 * a wrapper there.
 */
const emptying = fc.uniqueArray(fc.tuple(fc.constantFrom("menu", "rooms", "lines", "result"), fc.constantFrom(...SHAPES.slice(0, 2))), {selector: ([key]) => key, minLength: 1, maxLength: 3})
  .map((entries) => ({object: entries.map(([key, shape]) => [key, shape({leaf: []})])}));

/**
 * Two to four values added one after another, from few keys and sources so that names
 * meet: in one value through the wrapper keys, across values, and with the source "menu"
 * that names a list at the top. Some values have empty arrays where lists go, more than
 * MAX_LISTS lists or lists of more than MAX_RECORDS records.
 */
const listsOrEmpty = fc.oneof({arbitrary: shortLists, weight: 5}, {arbitrary: longLists, weight: 1}, {arbitrary: fc.constant([]), weight: 2});
const additions = fc.array(
  fc.record({
    tree: fc.oneof(
      {arbitrary: trees(["menu", "rooms", "lines", ...WRAPPERS], listsOrEmpty, 2), weight: 4},
      {arbitrary: wide, weight: 2},
      {arbitrary: emptying, weight: 1},
    ),
    source: fc.constantFrom("website_get_state", "website_find_rooms", "menu", ""),
    asText: fc.boolean(),
  }),
  {minLength: 2, maxLength: 4},
);

test("a newer list replaces the older one of its name, an empty array removes it, and the limits keep what DataIndex's notes say", async () => {
  await fc.assert(
    fc.property(additions, (steps) => {
      const index = new DataIndex();
      // The lists the index should hold, by the add that brought each, then in its order.
      let held = [];
      steps.forEach(({tree, source, asText}, add) => {
        const {value, lists, empties} = built(tree);
        const expected = bringing(lists, source);
        const names = new Set(lists.map((list) => nameOf(list.path, source)));
        const emptied = new Set(empties.map((path) => nameOf(path, source)).filter((name) => !names.has(name)));
        const replaced = new Set(expected.map((list) => list.name));
        held = held.filter((entry) => !emptied.has(entry.name) && !replaced.has(entry.name));
        held.push(...expected.map((list, rank) => ({...list, add: add, rank: rank})));
        while (held.length > MAX_LISTS) {
          // The oldest add's lists go first, the last of them first.
          const oldest = held[0].add;
          held.splice(held.findLastIndex((entry) => entry.add === oldest), 1);
        }
        const returned = index.add(source, passed(value, asText));
        const where = `after add ${add + 1} of ${JSON.stringify(source)}: ${JSON.stringify(value).slice(0, 2000)}`;
        assert.deepEqual(returned.map(view), expected, `Brought ${where}`);
        assert.deepEqual(index.lists().map(view), held.map(view), `Held ${where}`);
        assert.equal(index.isEmpty(), held.length === 0);
      });
    }),
    {numRuns: 100},
  );
});
