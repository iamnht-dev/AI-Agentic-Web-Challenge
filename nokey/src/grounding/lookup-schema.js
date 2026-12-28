// The grammar of nokey_lookup's arguments, and the check of a call against the
// Data_Index, with no browser dependencies so Node tests can run it.
//
// The model writes each lookup call as JSON under a JSON schema it cannot step outside
// of. The schema comes from the Data_Index, so a call can only name a list the index
// holds, that list's fields, and the operators and values each field's kind takes. The
// lists reach the model through this grammar and through notes next to the data, never
// through the system prompt, which stays the same as data arrives. Lookup.run() checks
// each call again, since a call can also come from elsewhere, such as a test.
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * Builds the JSON schema of nokey_lookup's arguments, holds the operators each kind of
 * field takes, and checks a call against the index for Lookup.run().
 *
 * A call is {list, filters, sortBy, descending, limit}, with every key, in that order:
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
 * - descending: true for the largest first.
 * - limit: an integer from 0 to MAX_LIMIT, where 0 keeps every record.
 *
 * Text fields take no atLeast or atMost: Requirement 3.6 compares only numbers that way,
 * and the money in a text is compared through its amount fields.
 *
 * The schema is an anyOf with one branch per list. The list's name comes first, so it
 * decides which fields the rest of the call may name. The schema uses only keywords that
 * ToolPrompt.SCHEMA_KEYWORDS keeps.
 *
 * read() checks a call against the index and gives it as Lookup.run() uses it. Where the
 * meaning is plain, it takes more than the schema does: no filters, or null, for none; no
 * sortBy, or null, for ""; a descending other than true for false; a limit that is not a
 * number for 0, and any other limit cut to an integer from 0 to MAX_LIMIT. A number
 * field's value may be a text that Numbers.parse() reads, such as "45.000 ₫"; a boolean
 * field's value true, false, "true" or "false"; and a choice or text field's value a
 * number or a boolean, as String() writes it. A choice field's equals and notEquals take
 * any text too. It applies every filter, even past MAX_FILTERS. Anything else is an
 * error: a list the index lacks, a field the list lacks, an operator the field's kind
 * does not take, a value it cannot compare, or a sortBy that is not a number field.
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
   * The operators of a choice field that take one of its values. Its other operators
   * take any text.
   */
  static EXACT = ["equals", "notEquals"];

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
  static KEYS = ["list", "filters", "sortBy", "descending", "limit"];

  /**
   * Build the schema of a call's arguments, as the class notes.
   *
   * :param index: The Data_Index.
   * :return: {anyOf: [one branch per list, in the order of index.lists()]}, or null when
   *   the index holds no list, since then there is nothing to look up.
   */
  static of(index) {
    const lists = index.lists();
    return lists.length === 0 ? null : {anyOf: lists.map((list) => LookupSchema.branch(list))};
  }

  /**
   * Build the branch of one list.
   *
   * :param list: The list, as DataIndex.list() gives it.
   * :return: The object schema of a call on that list. A list with no fields takes only
   *   an empty filters array.
   */
  static branch(list) {
    const filters = list.fields.flatMap((field) => LookupSchema.filtersOf(field));
    const numbers = list.fields.filter((field) => field.kind === "number").map((field) => field.name);
    return {
      type: "object",
      properties: {
        list: {const: list.name},
        filters: filters.length > 0
          ? {type: "array", maxItems: LookupSchema.MAX_FILTERS, items: {anyOf: filters}}
          : {type: "array", maxItems: 0},
        // A number field named "" cannot be sorted by: "" keeps the list's order.
        sortBy: {type: "string", enum: [...new Set(["", ...numbers])]},
        descending: {type: "boolean"},
        limit: {type: "integer", minimum: 0, maximum: LookupSchema.MAX_LIMIT},
      },
      required: [...LookupSchema.KEYS],
      additionalProperties: false,
    };
  }

  /**
   * Build the filter schemas of one field: one for each group of its operators that
   * take the same values, as the class notes.
   *
   * :param field: One of a list's fields.
   * :return: The object schemas of the field's filters.
   */
  static filtersOf(field) {
    const ops = LookupSchema.operators(field);
    if (field.kind === "boolean") {
      return [LookupSchema.filter(field.name, ops, {type: "string", enum: ["true", "false"]})];
    }
    if (field.kind === "number") {
      return [LookupSchema.filter(field.name, ops, {type: "number"})];
    }
    if (field.kind === "choice") {
      return [
        LookupSchema.filter(field.name, LookupSchema.EXACT, {type: "string", enum: [...field.values]}),
        LookupSchema.filter(field.name, ops.filter((op) => !LookupSchema.EXACT.includes(op)), {type: "string"}),
      ];
    }
    return [LookupSchema.filter(field.name, ops, {type: "string"})];
  }

  /**
   * Build the schema of one filter.
   *
   * :param name: The field's name.
   * :param ops: The operators it may use.
   * :param value: The schema of the value they take.
   * :return: The object schema {field, op, value}.
   */
  static filter(name, ops, value) {
    return {
      type: "object",
      properties: {field: {const: name}, op: {type: "string", enum: [...ops]}, value: value},
      required: ["field", "op", "value"],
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
   * :return: {list, filters, sort, descending, limit}: the list as the index holds it;
   *   filters as [{field, op, value}], with the field as the list holds it and the value
   *   as the field's kind compares it: a number, a boolean or a text; and sort, the field
   *   to sort by, or null. Or {error}: a text that says what is wrong, and names every
   *   list of the index for a list it lacks, or every field of the list for a field the
   *   list lacks.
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
    for (const filter of filters) {
      const test = LookupSchema.readFilter(list, filter);
      if (test.error !== undefined) {
        return test;
      }
      tests.push(test);
    }
    const sortBy = RecordFields.own(given, "sortBy") ?? "";
    let sort = null;
    if (sortBy !== "") {
      sort = LookupSchema.fieldOf(list, sortBy);
      if (sort === null) {
        return LookupSchema.unknownField(list, sortBy);
      }
      if (sort.kind !== "number") {
        const numbers = list.fields.filter((field) => field.kind === "number" && field.name !== "").map((field) => field.name);
        return {error: numbers.length > 0
          ? `sortBy takes a number field of ${list.name}: ${numbers.join(", ")}, or "" to keep the list's order.`
          : `the list ${list.name} has no number field to sort by: use "" to keep its order.`};
      }
    }
    const limit = RecordFields.own(given, "limit");
    return {
      list: list,
      filters: tests,
      sort: sort,
      descending: RecordFields.own(given, "descending") === true,
      limit: typeof limit === "number" && Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 0), LookupSchema.MAX_LIMIT) : 0,
    };
  }

  /**
   * Check one filter of a call, as the class notes.
   *
   * :param list: The call's list.
   * :param filter: The filter, as the call gives it: {field, op, value}.
   * :return: {field, op, value}, as read() gives each filter, or {error}.
   */
  static readFilter(list, filter) {
    const name = RecordFields.own(filter, "field");
    const field = LookupSchema.fieldOf(list, name);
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
   * Find a field of a list by its name.
   *
   * :param list: The list.
   * :param name: The name, or any value.
   * :return: The field, as the list holds it, or null when the list has none of that name.
   */
  static fieldOf(list, name) {
    return typeof name === "string" ? list.fields.find((field) => field.name === name) ?? null : null;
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
