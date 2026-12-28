// Feature: nokey-grounded-answers, Property 4: The lookup is offered exactly when the index holds a list
//
// For any site tools and any index, answerSchema has a nokey_lookup branch if and only
// if the index is not empty.
//
// **Validates: Requirements 3.3**
//
// The test builds the answer grammar as the responder does: the request's tools without
// render_cruse (ToolPrompt.usableTools), with Lookup.schema(index) only when the index is
// not empty. It also builds it with Lookup.schema(index) passed as it is, which must give
// no lookup for an empty index either. It finds the lookup branch by walking the grammar:
// the alternatives of its top-level anyOf, or the grammar itself when it has none, and at
// any depth each const or enum that names nokey_lookup.
//
// The generators:
//
// - Site tools: 0 to 4 OpenAI-style tool definitions, as sample-tools.mjs writes them:
//   the sites' tool names or new "website_" names, a description or none, and parameter
//   schemas whose properties have enums, bounds, keywords the grammar drops, arrays,
//   nested objects and anyOf. render_cruse is among them now and then, and alone too. No
//   site tool is named nokey_lookup.
// - An index: new DataIndex(), then 0 to 4 add() calls. A value brings 1 to 3 lists
//   under its keys, or one list at its top or under a wrapper key, named after the
//   source; holds no list: a text, JSON or not, a scalar, an object of scalars, an array
//   of scalars or an array that mixes an object and a text; or holds empty arrays, which
//   remove the lists of their names. Records have fields of every kind, or none. Each
//   value goes to add() as parsed JSON or as its text. Every list is named from
//   LIST_NAMES, so a value with an empty array at each of them empties the index.
//
// Run: npm test, or node --test nokey/tests/prompt/answer-schema.property.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { DataIndex } from "../../src/grounding/data-index.js";
import { Lookup } from "../../src/grounding/lookup.js";
import { ToolPrompt } from "../../src/prompt/tool-prompt.js";
import { TOOLS } from "./sample-tools.mjs";

/**
 * The name of NoKey's lookup tool, which the grammar's lookup branch calls.
 */
const LOOKUP = "nokey_lookup";

/**
 * The runtime's chat-widget tool, which usableTools() leaves out.
 */
const RENDER_CRUSE = TOOLS.find((tool) => tool.function.name === "render_cruse");

/**
 * The names of site tools: those of the sites, and new ones.
 */
const TOOL_NAMES = [
  "website_add_to_cart", "website_set_quantities", "website_place_demo_order", "website_get_restaurant_state",
  "website_get_guesthouse_state", "website_book_room", "website_find_tours",
];
const toolNames = fc.oneof(
  {arbitrary: fc.constantFrom(...TOOL_NAMES), weight: 3},
  {arbitrary: fc.stringMatching(/^website_[a-z][a-z_]{0,20}$/), weight: 1},
);

/**
 * Descriptions of tools, one past ToolPrompt.MAX_DESCRIPTION_CHARS among them.
 */
const DESCRIPTIONS = [
  "Adds a quantity of one item to the order.", "Gives the guesthouse's rooms, rates and house policies.",
  "Finds the tours that run on a date.", "", "Places the demo order once the visitor confirms it. ".repeat(10),
];

/**
 * The schemas of the arguments' properties, and their names.
 */
const PROPERTIES = [
  {type: "string", enum: ["suon", "chay", "tra-da"], description: "Menu id."},
  {type: "integer", minimum: 1, maximum: 50},
  {type: "string", maxLength: 30, format: "x-name"},
  {type: "boolean", description: "True once the visitor confirms."},
  {type: "array", items: {type: "string", enum: ["garden", "lantern"]}, maxItems: 4},
  {type: "object", properties: {adults: {type: "integer", minimum: 1}, children: {type: "integer", minimum: 0}}, required: ["adults"]},
  {anyOf: [{type: "string"}, {type: "number"}], description: "A date, or a day of the month."},
  {type: "string", pattern: "^[0-9]{2}:[0-9]{2}$", examples: ["18:30"]},
];
const PROPERTY_NAMES = ["id", "quantity", "person", "confirm", "rooms", "guests", "date", "time"];

/**
 * Parameter schemas: an object schema with 0 to 4 properties, some required, closed or
 * not; or none, a bare object schema, or an empty one.
 */
const parameters = fc.oneof(
  {
    arbitrary: fc.uniqueArray(fc.tuple(fc.constantFrom(...PROPERTY_NAMES), fc.constantFrom(...PROPERTIES)), {selector: ([name]) => name, maxLength: 4})
      .chain((properties) => fc.record({required: fc.subarray(properties.map(([name]) => name)), closed: fc.boolean()})
        .map(({required, closed}) => ({
          type: "object",
          ...(closed ? {additionalProperties: false} : {}),
          required: required,
          properties: Object.fromEntries(properties),
        }))),
    weight: 4,
  },
  {arbitrary: fc.constantFrom(undefined, {type: "object"}, {}), weight: 1},
);

/**
 * One tool definition, as the runtime sends it.
 */
const tools = fc.record({name: toolNames, description: fc.option(fc.constantFrom(...DESCRIPTIONS)), parameters: parameters})
  .map(({name, description, parameters: schema}) => ({
    type: "function",
    function: {name: name, ...(description === null ? {} : {description: description}), ...(schema === undefined ? {} : {parameters: schema})},
  }));

/**
 * The tools of a request: 0 to 4 with distinct names, the sample tools among them; or
 * none, or render_cruse alone, so that no site tool is offered.
 */
const siteTools = fc.oneof(
  {
    arbitrary: fc.uniqueArray(fc.oneof({arbitrary: tools, weight: 5}, {arbitrary: fc.constantFrom(...TOOLS), weight: 1}), {
      selector: (tool) => tool.function.name,
      maxLength: 4,
    }),
    weight: 3,
  },
  {arbitrary: fc.constantFrom([], [RENDER_CRUSE]), weight: 1},
);

/**
 * The names of every list a value brings, and the sources whose names a list at the top
 * of a value takes: "menu", "rooms" and, for "", DataIndex's "records".
 */
const LIST_NAMES = ["menu", "rooms", "tours", "cart.lines", "cart.people", "thực_đơn", "records"];
const SOURCES = ["website_get_restaurant_state", "website_get_guesthouse_state", "menu", "rooms", ""];
const TOP_SOURCES = ["menu", "rooms", ""];

/**
 * The fields of records: names, numbers and prices, choices, booleans, long texts, money
 * in a text, nested prices and arrays of texts. Each value is null now and then.
 */
const FIELDS = {
  name: fc.constantFrom("Cơm tấm sườn", "Trà đá", "Garden Room", "Seal Rocks Cruise", "Margherita"),
  price: fc.oneof(fc.integer({min: 0, max: 300000}), fc.constantFrom("45.000 ₫", "$12.50", "12,50 €", "1 200")),
  category: fc.constantFrom("rice", "side", "drink"),
  spicy: fc.boolean(),
  note: fc.constantFrom("Dogs on a lead are welcome in the garden, but not in the dining room.", "Mở cửa từ 7 giờ sáng đến 9 giờ tối mỗi ngày."),
  rates: fc.constantFrom("$145.00 a night, $175.00 on weekends", "Adults $38.00, children $22.00"),
  fares: fc.record({adult: fc.constantFrom("$38.00", "$45.00"), child: fc.constantFrom("$22.00", "$0.00")}, {requiredKeys: [], noNullPrototype: true}),
  tags: fc.array(fc.constantFrom("vegan", "kids", "sea view"), {maxLength: 2}),
};
const record = fc.record(
  Object.fromEntries(Object.entries(FIELDS).map(([key, value]) => [key, fc.option(value, {freq: 6})])),
  {requiredKeys: [], noNullPrototype: true},
);

/**
 * The records of a list: one to four with any of the fields, or one to three with none,
 * which make a list with no fields.
 */
const records = fc.oneof(
  {arbitrary: fc.array(record, {minLength: 1, maxLength: 4}), weight: 3},
  {arbitrary: fc.array(fc.constant({}), {minLength: 1, maxLength: 3}), weight: 1},
);

/**
 * Put values at dotted names in a new object: "cart.lines" goes to {cart: {lines}}.
 *
 * :param entries: [name, value] pairs, the names from LIST_NAMES.
 * :return: The object.
 */
function nested(entries) {
  const top = {};
  for (const [name, value] of entries) {
    const parts = name.split(".");
    let at = top;
    for (const part of parts.slice(0, -1)) {
      at[part] ??= {};
      at = at[part];
    }
    at[parts[parts.length - 1]] = value;
  }
  return top;
}

/**
 * Put a value under a wrapper key, which list names leave out.
 *
 * :param value: The value.
 * :param wrapper: "result", "data" or null for none.
 * :return: The value, wrapped or not.
 */
function wrap(value, wrapper) {
  return wrapper === null ? value : {[wrapper]: value};
}
const wrappers = fc.constantFrom(null, "result", "data");

/**
 * Make the arbitrary of add() steps, {source, value, asText}, from that of their values.
 *
 * :param values: The arbitrary of the values.
 * :param sources: The sources to choose from.
 * :return: The arbitrary of the steps.
 */
function steps(values, sources = SOURCES) {
  return fc.record({source: fc.constantFrom(...sources), value: values, asText: fc.boolean()});
}

/**
 * Steps that bring lists: 1 to 3 names of LIST_NAMES, at least one with records and the
 * others empty arrays, under a wrapper key or not, with scalar fields beside them now and
 * then; or records at the top of the value, or under a wrapper key, named after the source.
 */
const bringing = fc.oneof(
  {
    arbitrary: steps(fc.record({
      entries: fc.uniqueArray(fc.tuple(fc.constantFrom(...LIST_NAMES), fc.oneof({arbitrary: records, weight: 5}, {arbitrary: fc.constant([]), weight: 1})), {
        selector: ([name]) => name,
        minLength: 1,
        maxLength: 3,
      }),
      wrapper: wrappers,
      noise: fc.boolean(),
    }).filter(({entries}) => entries.some(([, items]) => items.length > 0)).map(({entries, wrapper, noise}) => {
      const value = wrap(nested(entries), wrapper);
      return noise ? {...value, ok: true, hours: "7:00–21:00"} : value;
    })),
    weight: 3,
  },
  {arbitrary: steps(fc.tuple(records, wrappers).map(([items, wrapper]) => wrap(items, wrapper)), TOP_SOURCES), weight: 1},
);

/**
 * Steps with no list and no empty array: texts, one that looks like JSON but is cut off,
 * scalars, objects of scalars, arrays of scalars, an array of an object and a text, which
 * is no list, and list names that hold texts.
 */
const noList = steps(fc.oneof(
  fc.constantFrom("Open 7:00–21:00 every day.", "status: succeeded\nresult:\n  ok: true", "45.000 ₫", "", "{\"menu\": [{\"name\": "),
  fc.oneof(fc.integer(), fc.boolean(), fc.constant(null)),
  fc.record({ok: fc.boolean(), hours: fc.constantFrom("7:00–21:00", "closed"), total: fc.constantFrom("53.000 ₫", 12)}, {requiredKeys: [], noNullPrototype: true}),
  fc.array(fc.oneof(fc.integer(), fc.constantFrom("rice", "Garden Room")), {minLength: 1, maxLength: 3}),
  fc.tuple(fc.record({name: FIELDS.name, price: FIELDS.price}, {noNullPrototype: true}), fc.constantFrom("and more", 3)),
  fc.constant({result: {menu: "See the board.", rooms: ["Garden Room", "Lantern Room"]}}),
));

/**
 * Steps that empty lists: empty arrays at some of LIST_NAMES, under a wrapper key or not;
 * or an empty array at the top, or under a wrapper key, which empties the list named
 * after the source. And the step that empties every list: an empty array at each name.
 */
const emptying = fc.oneof(
  steps(fc.tuple(fc.subarray(LIST_NAMES, {minLength: 1}), wrappers).map(([names, wrapper]) => wrap(nested(names.map((name) => [name, []])), wrapper))),
  steps(wrappers.map((wrapper) => wrap([], wrapper)), TOP_SOURCES),
);
const emptyingAll = steps(wrappers.map((wrapper) => wrap(nested(LIST_NAMES.map((name) => [name, []])), wrapper)));

/**
 * Sequences of 0 to 4 steps, in shapes that make each case common: any steps; steps that
 * end by bringing a list; no step; steps that bring no list; and steps whose last one
 * empties every list held, after one that brings a list.
 */
const anyStep = fc.oneof({arbitrary: bringing, weight: 3}, {arbitrary: noList, weight: 1}, {arbitrary: emptying, weight: 1});
const sequences = fc.oneof(
  {arbitrary: fc.array(anyStep, {maxLength: 4}), weight: 2},
  {arbitrary: fc.tuple(fc.array(anyStep, {maxLength: 3}), bringing).map(([before, last]) => [...before, last]), weight: 2},
  {arbitrary: fc.constant([]), weight: 1},
  {arbitrary: fc.array(fc.oneof(noList, emptying), {minLength: 1, maxLength: 4}), weight: 1},
  {arbitrary: fc.tuple(fc.array(anyStep, {maxLength: 2}), bringing, emptyingAll).map(([before, last, all]) => [...before, last, all]), weight: 1},
);

/**
 * Give the alternatives of a grammar: its top-level anyOf, or the grammar itself.
 *
 * :param schema: The grammar.
 * :return: The alternatives, each an object schema.
 */
function alternatives(schema) {
  return Array.isArray(schema.anyOf) ? schema.anyOf : [schema];
}

/**
 * Tell whether an alternative of the answer grammar is the lookup's: its "next" is
 * nokey_lookup.
 *
 * :param branch: The alternative.
 * :return: True for the lookup branch.
 */
function isLookup(branch) {
  return branch?.properties?.next?.const === LOOKUP;
}

/**
 * Find, at any depth of a schema, each const or enum that names nokey_lookup.
 *
 * :param node: The schema, or any part of it.
 * :param path: The path of the node so far.
 * :return: The paths of the nodes that name it, such as ".properties.next".
 */
function namings(node, path = "") {
  if (node === null || typeof node !== "object") {
    return [];
  }
  const own = node.const === LOOKUP || (Array.isArray(node.enum) && node.enum.includes(LOOKUP)) ? [path] : [];
  return [...own, ...Object.entries(node).flatMap(([key, value]) => namings(value, `${path}.${key}`))];
}

/**
 * Give the list names a lookup call's arguments can take: the const or enum of "list"
 * in each of their alternatives.
 *
 * :param args: The schema of the arguments.
 * :return: The names, in the schema's order.
 */
function listChoices(args) {
  return alternatives(args).flatMap((branch) => {
    const list = branch?.properties?.list ?? {};
    return Object.hasOwn(list, "const") ? [list.const] : Array.isArray(list.enum) ? list.enum : [];
  });
}

/**
 * Pass a step's value to add() as it is, or as the text a tool result holds.
 *
 * :param step: The step, {value, asText}.
 * :return: What add() takes.
 */
function passed({value, asText}) {
  return asText && typeof value !== "string" ? JSON.stringify(value) : value;
}

test("the answer grammar offers nokey_lookup exactly when the index holds a list, over exactly the index's lists", async () => {
  assert.equal(Lookup.NAME, LOOKUP);
  const seen = {never: 0, noList: 0, emptied: 0, oneList: 0, manyLists: 0, fieldless: 0, noToolsReply: 0, noToolsLookup: 0, renderCruse: 0};
  await fc.assert(
    fc.property(siteTools, sequences, (requestTools, added) => {
      const index = new DataIndex();
      let everHeld = false;
      for (const step of added) {
        index.add(step.source, passed(step));
        everHeld ||= !index.isEmpty();
      }
      const names = index.lists().map((list) => list.name);
      assert.equal(index.isEmpty(), names.length === 0);
      const lookup = Lookup.schema(index);
      if (names.length === 0) {
        // An empty index has no list to look up: null, or an anyOf with no branch.
        assert.ok(lookup === null || (Array.isArray(lookup.anyOf) && lookup.anyOf.length === 0), JSON.stringify(lookup));
      }
      const usable = ToolPrompt.usableTools(requestTools);
      const where = `Tools ${JSON.stringify(usable.map((fn) => fn.name))}, lists ${JSON.stringify(names)}, after ${JSON.stringify(added).slice(0, 1500)}`;
      // As the responder builds it, and with Lookup.schema() passed as it is.
      for (const schema of [ToolPrompt.answerSchema(usable, index.isEmpty() ? null : lookup), ToolPrompt.answerSchema(usable, lookup)]) {
        const found = alternatives(schema).filter((branch) => isLookup(branch));
        // No other part of the grammar names nokey_lookup, at any depth.
        assert.deepEqual(alternatives(schema).filter((branch) => !isLookup(branch)).flatMap((branch) => namings(branch)), [], where);
        assert.equal(found.length, names.length === 0 ? 0 : 1, where);
        if (found.length === 1) {
          // The branch names nokey_lookup as its next step and as its call's name.
          assert.deepEqual(namings(found[0]), [".properties.next", ".properties.tool_calls.items.properties.name"], where);
          const calls = found[0].properties.tool_calls;
          assert.ok(!(calls.maxItems < 1), where);
          assert.deepEqual(listChoices(calls.items.properties.arguments), names, where);
        }
      }
      seen.never += Number(added.length === 0);
      seen.noList += Number(added.length > 0 && !everHeld);
      seen.emptied += Number(everHeld && names.length === 0);
      seen.oneList += Number(names.length === 1);
      seen.manyLists += Number(names.length > 1);
      seen.fieldless += Number(index.lists().some((list) => list.fields.length === 0));
      seen.noToolsReply += Number(usable.length === 0 && names.length === 0);
      seen.noToolsLookup += Number(usable.length === 0 && names.length > 0);
      seen.renderCruse += Number(requestTools.some((tool) => tool.function.name === "render_cruse"));
    }),
    {numRuns: 100},
  );
  // The generators reach every case that the notes name.
  assert.deepEqual(Object.keys(seen).filter((what) => seen[what] === 0), [], JSON.stringify(seen));
});
