// The grammar of nokey_lookup's arguments, with no browser dependencies so Node tests
// can run it.
//
// The model writes each lookup call as JSON under a JSON schema it cannot step outside
// of. The schema comes from the Data_Index, so a call can only name a list the index
// holds, that list's fields, and the operators and values each field's kind takes. The
// lists reach the model through this grammar and through notes next to the data, never
// through the system prompt, which stays the same as data arrives.

/**
 * Builds the JSON schema of nokey_lookup's arguments, and holds the operators each kind
 * of field takes, which Lookup.run() checks too.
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
 * The schema is an anyOf with one branch per list. The list's name comes first, so it
 * decides which fields the rest of the call may name. The schema uses only keywords that
 * ToolPrompt.SCHEMA_KEYWORDS keeps.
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
        sortBy: {type: "string", enum: ["", ...numbers]},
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
}
