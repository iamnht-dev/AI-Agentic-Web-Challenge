// nokey_lookup, NoKey's own tool over the Data_Index, with no browser dependencies so
// Node tests can run it.
//
// A 1.7B model reads a question well but filters, compares and ranks records badly. So
// the model only says what to look up, as a call to nokey_lookup, and this code keeps,
// orders and counts the records of the site's own data. The Runtime never sees the tool:
// NoKey runs it and gives the model its result in the same Turn.
import { LookupSchema } from "./lookup-schema.js";
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * nokey_lookup: its name, its fixed description, its grammar, running a call, and the
 * texts around it.
 *
 * A call is {list, filters, sortBy, order, limit}, as LookupSchema describes it and
 * LookupSchema.read() checks it. run() gives its records in three steps:
 *
 * 1. Filter. A record stays when it passes every filter. A filter reads the record's
 *    value of its field as RecordFields.value() does, so a number field's "45.000 ₫" is
 *    45000, and an amount field's value is the amount at its position:
 *    - equals: the value is the filter's: the same number or boolean, or the same text
 *      once both are folded, as fold() notes, or a text that lists the filter's among
 *      others, parted by "," or ";", as equals() reads it;
 *    - contains: the folded value holds the folded text;
 *    - atLeast and atMost: the number is at least, or at most, the filter's;
 *    - notEquals and notContains: the record fails equals, or contains.
 *    A record with no value for the field fails equals, contains, atLeast and atMost, so
 *    it passes notEquals and notContains: each "not" is the exact opposite of its test.
 * 2. Sort. With a sortBy, the records go by the field's number, smallest first, or
 *    largest first when the order says so. Records with no number for it go last either
 *    way. The sort is stable: records with the same number, or with none, keep the
 *    list's order. With no sortBy, every record keeps the list's order.
 * 3. Limit. A limit of 0 keeps every record. A limit above 0 keeps that many, then, with
 *    a sortBy, every later record tied with the last one kept: with the same number, or
 *    with none when it has none. With no sortBy, nothing ties.
 *
 * A small model gets some calls wrong in ways whose meaning is plain, so run() forgives
 * them, and the result text says how in a note after its first line:
 * - a field name written another way, and a sortBy that is not a number field, as
 *   LookupSchema.read() notes;
 * - equals filters on one field, which could never all pass, pass a record with any of
 *   them (groups());
 * - an equals or notEquals on a text or choice field whose text no record has, but some
 *   record's text holds, is read as contains or notContains (readAs()).
 *
 * The result text, which the model reads, gives the call, the number of records, one line
 * per record and ROWS_RULE. A line holds the record's Record_Name, then its fields with a
 * value, as the site wrote them, in the list's order. It leaves out the amount fields,
 * whose text is there, and for a record with a Record_Name, the field that gives the name
 * and the id, since a reply names records by their Record_Name. With no record, the text
 * says so and ends with NONE_MATCH. A call that LookupSchema.read() refuses, such as one
 * naming a list or a field the index lacks, which the fixed grammar lets the model write,
 * gives an error text that names the index's lists, or the list's fields (Requirement
 * 3.12).
 */
export class Lookup {
  /**
   * The tool's name, which the model writes to call it.
   */
  static NAME = "nokey_lookup";

  /**
   * What the tool does and how to call it, for NoKey's instructions in the system
   * prompt. The words are fixed: lists and fields reach the model in notes next to the
   * data and in the grammar, so the system prompt stays the same as data arrives
   * (Requirement 3.14). The order's words are short: a longer sentence, with examples
   * of each order, changed the model's answers in turns that call no lookup.
   */
  static DESCRIPTION = [
    "nokey_lookup filters, sorts and limits the records of one list from the site's data, exactly.",
    "Call it before you answer a question that picks records by a field or ranks them, such as the ones that are or are not something, the cheapest or the largest, or those above or below a number: never compare or rank records yourself.",
    "Its arguments are list, the list's name; filters, the tests that every record returned passes, each {field, op, value}; sortBy, a number field to order the records by, or \"\" to keep the list's order; order, \"largest first\" for the largest first, else \"smallest first\"; and limit, how many records to return, or 0 for all of them.",
    "The op is equals, notEquals, contains or notContains for a text or choice field; equals or notEquals with \"true\" or \"false\" for a boolean field; and equals, notEquals, atLeast or atMost with a number for a number field.",
    "A field <name>.amount1, amount2 or amount3 holds the first, second or third amount of money in the text field <name>.",
    "Records tied with the last one are returned too. A note after the site's data names its lists and their fields.",
  ].join(" ");

  /**
   * The last line of a result with records.
   */
  static ROWS_RULE = "Reply from these records only: name the ones that answer the visitor's question, and no record that is not listed here.";

  /**
   * The last line of a result with no record (Requirement 3.13).
   */
  static NONE_MATCH = "Tell the visitor that none match, and name no record.";

  /**
   * Build the grammar of a call's arguments: the same schema for every index that holds
   * a list, as LookupSchema notes, so the answer grammar's text does not change as data
   * arrives. run() checks the names a call gives against the index.
   *
   * :param index: The Data_Index.
   * :return: The JSON schema, or null when the index holds no list.
   */
  static schema(index) {
    return LookupSchema.of(index);
  }

  /**
   * Give the schema of a call's arguments for any index, empty or not, as the answer
   * grammar of a page always holds it: LookupSchema.fixed().
   *
   * :return: The schema.
   */
  static grammar() {
    return LookupSchema.fixed();
  }

  /**
   * Run a call, as the class notes.
   *
   * :param index: The Data_Index.
   * :param args: The call's arguments, as parsed JSON, such as {list: "menu", filters:
   *   [{field: "category", op: "notEquals", value: "drink"}], sortBy: "price",
   *   order: "smallest first", limit: 1}.
   * :return: {ok, rows, names, text, call, numberFields}: ok is false for an error; rows,
   *   the records, as the list holds them, in order; names, their Record_Names, once
   *   each, in that order; text, the result or the error, for the model; call, the call
   *   as read, in plain JSON, or null for an error; numberFields, the number fields the
   *   call sorts or filters by, the sort field first, whose values rowsReply() writes.
   */
  static run(index, args) {
    const read = LookupSchema.read(index, args);
    if (read.error !== undefined) {
      return {ok: false, rows: [], names: [], text: `Error from ${Lookup.NAME}: ${read.error}`, call: null, numberFields: []};
    }
    const notes = [...read.notes];
    const filters = read.filters.map((filter) => Lookup.readAs(read.list, filter, notes));
    const groups = Lookup.groups(filters, notes);
    const passing = read.list.records.filter((record) => groups.every((group) => group.some((filter) => Lookup.passes(record, filter))));
    const rows = Lookup.limited(Lookup.sorted(passing, read.sort, read.descending), read.sort !== null, read.limit)
      .map((item) => item.record);
    const call = {
      list: read.list.name,
      filters: filters.map((filter) => ({field: filter.field.name, op: filter.op, value: filter.value})),
      sortBy: read.sort === null ? "" : read.sort.name,
      order: LookupSchema.ORDERS[read.descending ? 1 : 0],
      limit: read.limit,
    };
    const numberFields = [];
    for (const field of [read.sort, ...read.filters.map((filter) => filter.field)]) {
      if (field !== null && field.kind === "number" && !numberFields.includes(field)) {
        numberFields.push(field);
      }
    }
    const names = new Set(rows.map((row) => RecordFields.recordName(row)).filter((name) => name !== null));
    return {
      ok: true,
      rows: rows,
      names: [...names],
      text: Lookup.resultText(read.list, call, rows, notes, groups),
      call: call,
      numberFields: numberFields,
    };
  }

  /**
   * Read an equals or notEquals filter on a text or choice field as contains or
   * notContains when no record of the list has its text, as equals() reads it, and some
   * record's text holds it, folded, as the class notes. Each reading adds a note.
   *
   * :param list: The call's list.
   * :param filter: {field, op, value}, as LookupSchema.read() gives it.
   * :param notes: The call's notes.
   * :return: {field, op, value, given}: the filter as run() applies it, with given, the op
   *   the call wrote.
   */
  static readAs(list, filter, notes) {
    const reading = {...filter, given: filter.op};
    const kind = filter.field.kind;
    if (!["equals", "notEquals"].includes(filter.op) || kind === "number" || kind === "boolean") {
      return reading;
    }
    const want = Lookup.fold(filter.value);
    const texts = list.records.map((record) => RecordFields.value(record, filter.field)).filter((have) => typeof have === "string");
    const named = `${filter.field.name} ${filter.op} ${Lookup.oneLine(filter.value)}`;
    if (texts.some((have) => Lookup.equals(have, filter.value))) {
      const listed = texts.find((have) => Lookup.fold(have) !== want && Lookup.equals(have, filter.value));
      if (listed !== undefined) {
        Lookup.noteOnce(notes, `${named} also counts the texts that list it among others, such as ${JSON.stringify(Lookup.oneLine(listed))}.`);
      }
      return reading;
    }
    if (want === "" || !texts.some((have) => Lookup.fold(have).includes(want))) {
      return reading;
    }
    const op = filter.op === "equals" ? "contains" : "notContains";
    Lookup.noteOnce(notes, `no ${filter.field.name} is ${JSON.stringify(Lookup.oneLine(filter.value))}, so ${named} was read as ${op}.`);
    return {...reading, op: op};
  }

  /**
   * Group the filters a record must pass: the filters the call wrote as equals on one
   * field form one group, which a record passes with any of them, since one field holds
   * one value and two equals could never both pass; every other filter is a group of its
   * own. A group of more than one equals adds a note.
   *
   * :param filters: The filters, as readAs() gives them, in the call's order.
   * :param notes: The call's notes.
   * :return: The groups, each a list of filters, in the order of their first filter.
   */
  static groups(filters, notes) {
    const groups = [];
    const equals = new Map();
    for (const filter of filters) {
      if (filter.given !== "equals") {
        groups.push([filter]);
      } else if (equals.has(filter.field)) {
        equals.get(filter.field).push(filter);
      } else {
        const group = [filter];
        equals.set(filter.field, group);
        groups.push(group);
      }
    }
    for (const [field, group] of equals) {
      if (group.length > 1) {
        Lookup.noteOnce(notes, `the ${group.length} equals filters on ${field.name} were read as either value: a record passes with any of them.`);
      }
    }
    return groups;
  }

  /**
   * Add a note to a call's notes, unless they hold it.
   *
   * :param notes: The notes.
   * :param note: The note.
   */
  static noteOnce(notes, note) {
    if (!notes.includes(note)) {
      notes.push(note);
    }
  }

  /**
   * Tell whether a record's text equals a filter's text: folded, the whole text is the
   * filter's, or one of its parts is, where "," and ";" part a text that lists things,
   * such as "Egg, fish (fish sauce)".
   *
   * :param have: The record's text.
   * :param value: The filter's text.
   * :return: True when they are equal.
   */
  static equals(have, value) {
    const want = Lookup.fold(value);
    const folded = Lookup.fold(have);
    return folded === want || (want !== "" && /[,;]/.test(folded) && folded.split(/[,;]/).some((part) => part.trim() === want));
  }

  /**
   * Tell whether a record passes a filter, as the class notes.
   *
   * :param record: A record, as the list holds it.
   * :param filter: {field, op, value}, as LookupSchema.read() gives it.
   * :return: True when it passes.
   */
  static passes(record, {field, op, value}) {
    const have = RecordFields.value(record, field);
    const equal = () => have !== null && (typeof have === "string" ? Lookup.equals(have, value) : have === value);
    const contains = () => have !== null && Lookup.fold(have).includes(Lookup.fold(value));
    switch (op) {
      case "equals":
        return equal();
      case "notEquals":
        return !equal();
      case "contains":
        return contains();
      case "notContains":
        return !contains();
      case "atLeast":
        return have !== null && have >= value;
      case "atMost":
        return have !== null && have <= value;
      default:
        return false;
    }
  }

  /**
   * Sort records by a number field, stably, as the class notes.
   *
   * :param records: The records that passed the filters, in the list's order.
   * :param field: The field to sort by, or null to keep the order.
   * :param descending: True for the largest first.
   * :return: [{record, key}] in the new order, with key the record's number for the
   *   field, or null when it has none or there is no field.
   */
  static sorted(records, field, descending) {
    const keyed = records.map((record, at) => ({record: record, at: at, key: field === null ? null : RecordFields.value(record, field)}));
    if (field !== null) {
      keyed.sort((a, b) => {
        if (a.key === null || b.key === null) {
          return Number(a.key === null) - Number(b.key === null) || a.at - b.at;
        }
        return (descending ? b.key - a.key : a.key - b.key) || a.at - b.at;
      });
    }
    return keyed.map((item) => ({record: item.record, key: item.key}));
  }

  /**
   * Apply a call's limit, with the ties at it, as the class notes.
   *
   * :param keyed: [{record, key}], as sorted() gives them.
   * :param sorting: True when the call sorts, so records can tie.
   * :param limit: The call's limit, 0 for none.
   * :return: The items kept, in order.
   */
  static limited(keyed, sorting, limit) {
    if (limit === 0 || keyed.length <= limit) {
      return keyed;
    }
    let end = limit;
    while (sorting && end < keyed.length && keyed[end].key === keyed[limit - 1].key) {
      end += 1;
    }
    return keyed.slice(0, end);
  }

  /**
   * Write the result of a call for the model, as the class notes: a first line with the
   * call, such as "Result of nokey_lookup (menu: category notEquals drink; by price,
   * smallest first; limit 1):", then "1 record:", the record lines and ROWS_RULE; or "No
   * record matches." and NONE_MATCH. Records past the limit, which tie with the last one,
   * are counted on the second line. With a sort, the second line says its order again,
   * next to the records: "1 record, sorted by price, smallest first:" or "3 records,
   * sorted by price, largest first (limit 2, plus 1 tied on price):". Equals filters read
   * as either value show as one: "category equals rice or side". Each note of what was
   * forgiven follows the first line, as "Note: ...".
   *
   * :param list: The call's list.
   * :param call: The call, as run() gives it.
   * :param rows: The records the call returns.
   * :param notes: The notes of what was forgiven, from LookupSchema.read() and run().
   * :param groups: The filters as run() groups them, or null for one group per filter.
   * :return: The text, one line per record.
   */
  static resultText(list, call, rows, notes = [], groups = null) {
    const parts = (groups ?? call.filters.map((filter) => [filter])).map((group) => {
      const ops = new Set(group.map((filter) => filter.op));
      const values = group.map((filter) => `${ops.size > 1 ? `${filter.op} ` : ""}${Lookup.oneLine(filter.value)}`);
      const field = typeof group[0].field === "string" ? group[0].field : group[0].field.name;
      return `${field} ${ops.size > 1 ? "" : `${group[0].op} `}${values.join(" or ")}`;
    });
    if (call.sortBy !== "") {
      parts.push(`by ${call.sortBy}, ${call.order}`);
    }
    if (call.limit > 0) {
      parts.push(`limit ${call.limit}`);
    }
    const lines = [`Result of ${Lookup.NAME} (${call.list}${parts.length > 0 ? `: ${parts.join("; ")}` : ""}):`];
    lines.push(...notes.map((note) => `Note: ${note}`));
    if (rows.length === 0) {
      lines.push("No record matches.", Lookup.NONE_MATCH);
      return lines.join("\n");
    }
    const count = `${rows.length} ${rows.length === 1 ? "record" : "records"}`;
    const tied = call.limit > 0 ? rows.length - call.limit : 0;
    const order = call.sortBy === "" ? "" : `, sorted by ${call.sortBy}, ${call.order}`;
    lines.push(`${count}${order}${tied > 0 ? ` (limit ${call.limit}, plus ${tied} tied on ${call.sortBy})` : ""}:`);
    for (const row of rows) {
      lines.push(Lookup.recordLine(row, list.fields));
    }
    lines.push(Lookup.ROWS_RULE);
    return lines.join("\n");
  }

  /**
   * Write one record for the model, as the class notes: "- Trứng ốp la; price: 8.000 ₫;
   * category: side; spicy: false". A record with no Record_Name starts with its first
   * field.
   *
   * :param record: The record, as the list holds it.
   * :param fields: The list's fields.
   * :return: The line.
   */
  static recordLine(record, fields) {
    const name = RecordFields.recordName(record);
    const named = RecordFields.NAME_KEYS.find((key) => {
      const value = RecordFields.own(record, key);
      return typeof value === "string" && value.trim() !== "";
    });
    const parts = name === null ? [] : [name];
    for (const field of fields) {
      const value = RecordFields.own(record, field.name);
      const left = field.from !== undefined || (name !== null && (field.name === named || field.name === "id"));
      if (!left && !RecordFields.isMissing(value)) {
        parts.push(`${field.name}: ${Lookup.oneLine(value)}`);
      }
    }
    return `- ${parts.join("; ")}`;
  }

  /**
   * Write the note that goes after a tool result, or the read-ahead facts, that brings
   * lists: each list's name, its number of records, and its fields with their kinds, as
   * LookupSchema.describe() writes them. The note depends on the lists alone.
   *
   * :param lists: The lists, as DataIndex.listsIn() gives them.
   * :return: The note, such as "Lists that nokey_lookup can filter and sort:\n- menu (9
   *   records): price (number), category (choice: \"rice\", \"side\", \"drink\")", or ""
   *   when there is no list.
   */
  static listsNote(lists) {
    const lines = [];
    for (const list of lists ?? []) {
      const count = `${list.records.length} ${list.records.length === 1 ? "record" : "records"}`;
      const fields = list.fields.map((field) => LookupSchema.describe(field)).join(", ");
      lines.push(`- ${list.name} (${count}): ${fields || "no fields"}`);
    }
    return lines.length === 0 ? "" : [`Lists that ${Lookup.NAME} can filter and sort:`, ...lines].join("\n");
  }

  /**
   * Write the reply that replaces one naming records a lookup did not return
   * (Requirement 4.2): a Markdown list of the lookup's records, in its order, with no
   * words of NoKey's own, so it suits the Visitor's language. Each line is the record's
   * Record_Name, or for a record with none, its texts that are not numbers, joined with
   * ", "; then ": " and its values of the call's number fields (numberFields), as the
   * site wrote them, such as "- Trứng ốp la: 8.000 ₫" or "- Lantern Room: $125.00". A
   * call with no number field gives the names alone.
   *
   * :param result: A result of run().
   * :return: The reply, one line per record, or "" when the result has no record.
   */
  static rowsReply(result) {
    const lines = [];
    for (const row of result?.rows ?? []) {
      const values = (result.numberFields ?? []).map((field) => Lookup.written(row, field)).filter((text) => text !== null);
      const label = RecordFields.recordName(row) ?? Object.values(row)
        .filter((value) => typeof value === "string" && !RecordFields.isMissing(value) && Numbers.parse(value) === null)
        .map((value) => Lookup.oneLine(value).trim()).join(", ");
      const line = [label, values.join(", ")].filter((part) => part !== "").join(": ");
      if (line !== "") {
        lines.push(`- ${line}`);
      }
    }
    return lines.join("\n");
  }

  /**
   * Give a record's value of a number field as the site wrote it: the field's own value,
   * or for an amount field, the amount as its text holds it.
   *
   * :param record: The record, as the list holds it.
   * :param field: A number field of the list.
   * :return: The text, such as "8.000 ₫" or "$125.00", or null when it has none.
   */
  static written(record, field) {
    if (field.from !== undefined) {
      const text = RecordFields.own(record, field.from);
      return typeof text === "string" ? Numbers.moneyAmounts(text)[field.position - 1]?.text ?? null : null;
    }
    const value = RecordFields.own(record, field.name);
    return RecordFields.isMissing(value) ? null : Lookup.oneLine(value);
  }

  /**
   * Fold a text for comparing, so that visitors who type without accents or capitals
   * still find records: the accents of Latin letters go (the combining marks U+0300 to
   * U+036F once the text is decomposed), "đ" becomes "d", letters become lower case,
   * and each run of white space becomes one space, with none at the ends. So "Cà phê
   * sữa đá", "CA PHE SUA DA" and "ca  phe sua da" fold the same. The marks of other
   * scripts stay, so "ガ" does not become "カ".
   *
   * :param text: The text, or any value, which is read as text.
   * :return: The folded text.
   */
  static fold(text) {
    return String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
      .toLowerCase().replace(/đ/g, "d").replace(/\s+/g, " ").trim();
  }

  /**
   * Write a value on one line: its line breaks, and the white space around them, become
   * one space.
   *
   * :param value: The value, which is read as text.
   * :return: The text.
   */
  static oneLine(value) {
    return String(value).replace(/\s*(?:\r\n|[\n\r\u2028\u2029])\s*/g, " ");
  }
}
