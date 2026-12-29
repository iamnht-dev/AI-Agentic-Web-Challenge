// The grammar of nokey_lookup's arguments, and the check of a call against the
// Data_Index, with no browser dependencies so Node tests can run it.
//
// The model writes each lookup call as JSON under a JSON schema it cannot step outside
// of. That schema is the same text for every index: WebLLM keeps one compiled grammar,
// keyed by the schema's text, and its grammar engine compiles each new text for 5 to 20
// seconds and keeps every grammar it compiled, until its memory runs out. A schema that
// named the index's lists and fields changed the whole answer grammar each time a tool
// result brought a list. So the lists reach the model only through notes next to the
// data, never through the grammar or the system prompt, and read() checks each call
// against the index: a list or field the index lacks gets an error that names what it
// holds (Requirement 3.12), which the model reads before it tries again.
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * Builds the JSON schema of nokey_lookup's arguments, holds the operators each kind of
 * field takes, and checks a call against the index for Lookup.run().
 *
 * A call is {list, filters, sortBy, order, limit}, with every key, in that order:
 *
 * - list: the name of a list the index holds.
 * - filters: at most MAX_FILTERS tests {field, op, value}, each on one of the list's
 *   fields, with an op and a value that the field's kind takes:
 *   - boolean: equals or notEquals, with the text "true" or "false";
 *   - choice: equals or notEquals with one of the field's values, or contains or
 *     notContains with any text;
 *   - text: equals, notEquals, contains or notContains, with any text;
 *   - number, amount fields included: equals, notEquals, atLeast or atMost, with a
 *     number.
 * - sortBy: one of the list's number fields, or "" to keep the list's order.
 * - order: "smallest first" or "largest first", the order of sortBy's numbers. The words
 *   say the order, since a small model wrote the boolean descending: true for "the
 *   cheapest".
 * - limit: an integer from 0 to MAX_LIMIT, where 0 keeps every record.
 *
 * Text fields take no atLeast or atMost: Requirement 3.6 compares only numbers that way,
 * and the money in a text is compared through its amount fields.
 *
 * The schema is fixed, as the module notes: list, field and sortBy are any text, op is
 * one of OPS, and value is a text or a number. It holds every key in the order above,
 * and uses only keywords that ToolPrompt.SCHEMA_KEYWORDS keeps. Which names and values
 * fit the index is read()'s check, as below.
 *
 * read() checks a call against the index and gives it as Lookup.run() uses it. Where the
 * meaning is plain, it takes more than the schema does: no filters, or null, for none; no
 * sortBy, or null, for ""; an order other than "largest first", or none, for smallest
 * first, but for a call with no order that gives the old key descending: true, which is
 * largest first; a limit that is not a
 * number for 0, and any other limit cut to an integer from 0 to MAX_LIMIT. A number
 * field's value may be a text that Numbers.parse() reads, such as "45.000 ₫"; a boolean
 * field's value true, false, "true" or "false"; and a choice or text field's value a
 * number or a boolean, as String() writes it. A choice field's equals and notEquals take
 * any text too. It applies every filter, even past MAX_FILTERS.
 *
 * It also forgives two mistakes a small model makes, and says so in notes, which
 * Lookup.run() puts in the result text, so the model reads what was done:
 * - a field name the list lacks that has the nameKey() of exactly one of its fields,
 *   such as "Price" or "price_amount1", is read as that field;
 * - a sortBy naming a field that is not a number field is left out: the records keep the
 *   list's order, and the limit, which counted records in the order the call wanted, is
 *   not applied.
 * Anything else is an error: a list the index lacks, a field the list lacks, an operator
 * the field's kind does not take, or a value it cannot compare.
 */
export class LookupSchema {
  /**
   * The operators each kind of field takes.
   */
  static OPERATORS = {
    boolean: ["equals", "notEquals"],
    choice: ["equals", "notEquals", "contains", "notContains"],
    text: ["equals", "notEquals", "contains", "notContains"],
    number: ["equals", "notEquals", "atLeast", "atMost"],
  };

  /**
   * The most filters in one call, and the largest limit.
   */
  static MAX_FILTERS = 4;
  static MAX_LIMIT = 30;

  /**
   * What the value of a filter is, by its field's kind, for the errors read() writes.
   */
  static VALUES = {
    boolean: "\"true\" or \"false\"",
    choice: "a text",
    text: "a text",
    number: "a number",
  };

  /**
   * The keys of a call, in the order the model writes them.
   */
  static KEYS = ["list", "filters", "sortBy", "order", "limit"];

  /**
   * The values of a call's order, the default first.
   */
  static ORDERS = ["smallest first", "largest first"];

  /**
   * Every operator a filter can name, in the order of OPERATORS.
   */
  static OPS = ["equals", "notEquals", "contains", "notContains", "atLeast", "atMost"];

  /**
   * Build the schema of a call's arguments, as the class notes. It is the same for every
   * index that holds a list, so the answer grammar's text stays the same as data arrives.
   *
   * :param index: The Data_Index.
   * :return: The schema, from fixed(), or null when the index holds no list, since then
   *   there is nothing to look up.
   */
  static of(index) {
    return index.lists().length === 0 ? null : LookupSchema.fixed();
  }

  /**
   * Build the fixed schema of a call's arguments, as the class notes. Each call gives a
   * new copy, so a caller that changes it changes no other grammar.
   *
   * :return: The object schema.
   */
  static fixed() {
    return {
      type: "object",
      properties: {
        list: {type: "string"},
        filters: {
          type: "array",
          maxItems: LookupSchema.MAX_FILTERS,
          items: {
            type: "object",
            properties: {
              field: {type: "string"},
              op: {type: "string", enum: [...LookupSchema.OPS]},
              value: {anyOf: [{type: "string"}, {type: "number"}]},
            },
            required: ["field", "op", "value"],
            additionalProperties: false,
          },
        },
        sortBy: {type: "string"},
        order: {type: "string", enum: [...LookupSchema.ORDERS]},
        limit: {type: "integer", minimum: 0, maximum: LookupSchema.MAX_LIMIT},
      },
      required: [...LookupSchema.KEYS],
      additionalProperties: false,
    };
  }

  /**
   * Give the operators a field takes, by its kind. A field of any other kind takes the
   * operators of a text.
   *
   * :param field: One of a list's fields.
   * :return: The operators, in the order of OPERATORS.
   */
  static operators(field) {
    return LookupSchema.OPERATORS[field.kind] ?? LookupSchema.OPERATORS.text;
  }

  /**
   * Check a call against the index, as the class notes.
   *
   * :param index: The Data_Index.
   * :param args: The call's arguments, as parsed JSON.
   * :return: {list, filters, sort, descending, limit, notes}: the list as the index holds
   *   it; filters as [{field, op, value}], with the field as the list holds it and the
   *   value as the field's kind compares it: a number, a boolean or a text; sort, the
   *   field to sort by, or null; and notes, the sentences that say what was forgiven, as
   *   the class notes. Or {error}: a text that says what is wrong, and names every list of
   *   the index for a list it lacks, or every field of the list for a field the list lacks.
   */
  static read(index, args) {
    const given = RecordFields.isPlainObject(args) ? args : {};
    const name = RecordFields.own(given, "list");
    const list = typeof name === "string" ? index.list(name) : null;
    if (list === null) {
      const names = index.lists().map((item) => item.name);
      return {error: names.length > 0
        ? `there is no list ${LookupSchema.quoted(name)}. The lists are: ${names.join(", ")}. Use one of these names.`
        : `there is no list ${LookupSchema.quoted(name)}: the site's data has brought no list yet.`};
    }
    const filters = RecordFields.own(given, "filters") ?? [];
    if (!Array.isArray(filters)) {
      return {error: "filters is a list of tests, each {field, op, value}."};
    }
    const tests = [];
    const notes = [];
    for (const filter of filters) {
      const test = LookupSchema.readFilter(list, filter, notes);
      if (test.error !== undefined) {
        return test;
      }
      tests.push(test);
    }
    const sortBy = RecordFields.own(given, "sortBy") ?? "";
    const givenLimit = RecordFields.own(given, "limit");
    let limit = typeof givenLimit === "number" && Number.isFinite(givenLimit)
      ? Math.min(Math.max(Math.trunc(givenLimit), 0), LookupSchema.MAX_LIMIT) : 0;
    let sort = null;
    if (sortBy !== "") {
      sort = LookupSchema.fieldOf(list, sortBy, notes);
      if (sort === null) {
        return LookupSchema.unknownField(list, sortBy);
      }
      if (sort.kind !== "number") {
        const numbers = list.fields.filter((field) => field.kind === "number" && field.name !== "").map((field) => field.name);
        const others = numbers.length > 0 ? `; the number fields are ${numbers.join(", ")}` : "";
        notes.push(`sortBy ${sort.name} is not a number field${others}. So the records keep the list's order`
          + `${limit > 0 ? `, and the limit ${limit} was not applied` : ""}.`);
        sort = null;
        limit = 0;
      }
    }
    return {
      list: list,
      filters: tests,
      sort: sort,
      descending: LookupSchema.largestFirst(given),
      limit: limit,
      notes: notes,
    };
  }

  /**
   * Tell whether a call sorts largest first, as the class notes: its order is "largest
   * first", in any case and with any white space around it; or it has no order of
   * ORDERS and gives the old key descending: true.
   *
   * :param given: The call's arguments, as a plain object.
   * :return: True for the largest first.
   */
  static largestFirst(given) {
    const order = RecordFields.own(given, "order");
    const words = typeof order === "string" ? order.trim().toLowerCase().replace(/\s+/g, " ") : null;
    if (LookupSchema.ORDERS.includes(words)) {
      return words === LookupSchema.ORDERS[1];
    }
    return RecordFields.own(given, "descending") === true;
  }

  /**
   * Check one filter of a call, as the class notes.
   *
   * :param list: The call's list.
   * :param filter: The filter, as the call gives it: {field, op, value}.
   * :param notes: The call's notes, which a forgiven field name adds to.
   * :return: {field, op, value}, as read() gives each filter, or {error}.
   */
  static readFilter(list, filter, notes = []) {
    const name = RecordFields.own(filter, "field");
    const field = LookupSchema.fieldOf(list, name, notes);
    if (field === null) {
      return LookupSchema.unknownField(list, name);
    }
    const op = RecordFields.own(filter, "op");
    const ops = LookupSchema.operators(field);
    if (!ops.includes(op)) {
      return {error: `${field.name} is a ${field.kind} field: its op is ${LookupSchema.either(ops)}, not ${LookupSchema.quoted(op)}.`};
    }
    const given = RecordFields.own(filter, "value");
    const value = LookupSchema.valueOf(field, given);
    if (value === null) {
      return {error: `${field.name} ${op} takes ${LookupSchema.VALUES[field.kind] ?? LookupSchema.VALUES.text}, not ${LookupSchema.quoted(given)}.`};
    }
    return {field: field, op: op, value: value};
  }

  /**
   * Find a field of a list by its name: the field of that name, or else the one field
   * whose nameKey() is the name's, as the class notes. A name whose key two fields share,
   * or no field has, finds none.
   *
   * :param list: The list.
   * :param name: The name, or any value.
   * :param notes: The call's notes: a field found by its key adds "the field "Price" was
   *   read as price." once.
   * :return: The field, as the list holds it, or null when the list has none of that name.
   */
  static fieldOf(list, name, notes = []) {
    if (typeof name !== "string") {
      return null;
    }
    const exact = list.fields.find((field) => field.name === name);
    if (exact !== undefined) {
      return exact;
    }
    const key = LookupSchema.nameKey(name);
    const near = key === "" ? [] : list.fields.filter((field) => LookupSchema.nameKey(field.name) === key);
    if (near.length !== 1) {
      return null;
    }
    const note = `the field ${JSON.stringify(name)} was read as ${near[0].name}.`;
    if (!notes.includes(note)) {
      notes.push(note);
    }
    return near[0];
  }

  /**
   * Give the key that matches a field's name written another way: the name with the
   * accents of Latin letters gone, "đ" as "d", in small letters, and with only its letters
   * and digits. So "Price", "PRICE " and "price" share "price", and "price_amount1",
   * "price amount 1" and "price.amount1" share "priceamount1".
   *
   * :param name: The name, which is read as text.
   * :return: The key, "" for a name with no letter or digit.
   */
  static nameKey(name) {
    return String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
      .toLowerCase().replace(/đ/g, "d").replace(/[^\p{L}\p{N}]+/gu, "");
  }

  /**
   * Read a filter's value as its field's kind compares it, as the class notes.
   *
   * :param field: The filter's field.
   * :param value: The value, as the call gives it.
   * :return: A number for a number field, a boolean for a boolean field and a text for
   *   any other, or null when the value is none of what the field takes.
   */
  static valueOf(field, value) {
    if (field.kind === "number") {
      return Numbers.parse(value);
    }
    if (field.kind === "boolean") {
      const text = typeof value === "string" ? value.trim().toLowerCase() : value;
      return text === true || text === "true" ? true : text === false || text === "false" ? false : null;
    }
    if (typeof value === "string") {
      return value;
    }
    return (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" ? String(value) : null;
  }

  /**
   * Write the error for a field that a list lacks (Requirement 3.12).
   *
   * :param list: The list.
   * :param name: The field's name, as the call gives it.
   * :return: {error}, naming every field of the list, as describe() writes each.
   */
  static unknownField(list, name) {
    const fields = list.fields.map((field) => LookupSchema.describe(field));
    return {error: fields.length > 0
      ? `the list ${list.name} has no field ${LookupSchema.quoted(name)}. Its fields are: ${fields.join(", ")}. Use one of these names.`
      : `the list ${list.name} has no field ${LookupSchema.quoted(name)}: it has no fields, so use no filters and a sortBy of "".`};
  }

  /**
   * Describe a field for the model: its name and kind, with a choice field's values, or
   * the field and position an amount field comes from.
   *
   * :param field: One of a list's fields.
   * :return: The text, such as "price (number)", "category (choice: \"rice\", \"side\")"
   *   or "rates.amount1 (number: amount 1 of rates)".
   */
  static describe(field) {
    if (field.from !== undefined) {
      return `${field.name} (number: amount ${field.position} of ${field.from})`;
    }
    if (field.kind === "choice") {
      return `${field.name} (choice: ${field.values.map((value) => JSON.stringify(value)).join(", ")})`;
    }
    return `${field.name} (${field.kind})`;
  }

  /**
   * Write a value of a call as JSON, for an error.
   *
   * :param value: The value, as parsed JSON, or undefined when the call has none.
   * :return: The JSON text, such as "\"cost\"" or "null", with "\"\"" for no value.
   */
  static quoted(value) {
    return value === undefined ? "\"\"" : JSON.stringify(value);
  }

  /**
   * Join words as alternatives: "a", "a or b", "a, b or c".
   *
   * :param words: The words.
   * :return: The text.
   */
  static either(words) {
    return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
  }
}
