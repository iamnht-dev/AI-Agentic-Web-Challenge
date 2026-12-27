// The Data_Index: the lists of records NoKey finds in one conversation's Site_Data, with
// no browser dependencies so Node tests can run it.
//
// Sites return their data as JSON in tool results, and some give NoKey facts to read
// ahead. The index keeps the lists of records found there, such as a menu or a
// guesthouse's rooms, with a kind for each field, so nokey_lookup can filter and sort
// them. It also keeps every number the data holds, so the reply check can tell an amount
// the site gave from one the model made up.
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * The lists of records in one conversation's Site_Data, and the numbers it holds. Each
 * conversation has its own index.
 *
 * The lists in a value, such as a tool result, which add() and listsIn() find:
 *
 * - A list is an array of one or more items that are all plain objects: its records.
 * - The search starts at the value itself and goes through the values of plain objects
 *   and the items of arrays that are not lists, at any depth. It does not go into a
 *   list's records: an object or an array inside a record is part of the record, as
 *   RecordFields notes, so it is no list of its own.
 * - A list's path is its keys and array indexes from the top. Its name is that path
 *   without the wrapper keys (WRAPPERS), wherever they are, joined with ".":
 *   "result.menu" is "menu", "data.cart.lines" is "cart.lines" and "days.0" stays
 *   "days.0". A list whose path holds nothing else, such as the value itself or
 *   {result: [...]}, is named after the source, or UNNAMED when the source is "".
 * - The value's order is the order of a depth-first walk that takes an object's keys in
 *   the order Object.entries() gives them. When two lists of one value have the same
 *   name, the later one stands for both, in its own place.
 * - A value brings at most MAX_LISTS lists: the shallowest first, by the number of parts
 *   of the path that the name keeps, then in the value's order.
 *
 * The index:
 *
 * - Each list a value brings replaces the index's list of the same name. An empty array
 *   removes the index's list of its name, as an emptied cart does, unless the value also
 *   has a list of that name.
 * - The index holds at most MAX_LISTS lists. Past that, it drops the lists of the oldest
 *   add() first, and the last of that add's lists first. So right after add(), the index
 *   holds every list the value brought.
 * - A list holds at most MAX_RECORDS records and MAX_FIELDS fields, as RecordFields
 *   makes them.
 */
export class DataIndex {
  /**
   * The most lists a value brings, and the most the index holds.
   */
  static MAX_LISTS = 12;

  /**
   * The most records a list holds, and the most fields it has: see RecordFields.
   */
  static MAX_RECORDS = RecordFields.MAX_RECORDS;
  static MAX_FIELDS = RecordFields.MAX_FIELDS;

  /**
   * The keys that only wrap a result, which list names leave out.
   */
  static WRAPPERS = ["result", "data"];

  /**
   * The name of a list that neither its path nor its source names.
   */
  static UNNAMED = "records";

  constructor() {
    /**
     * The lists by name, in the order lists() gives them, as {list, add, rank}: the list,
     * the number of the add() that brought it, and its place among that add's lists.
     */
    this.entries = new Map();

    /**
     * Every number in the values added so far.
     */
    this.numbers = new Set();

    /**
     * How many times add() has run.
     */
    this.adds = 0;
  }

  /**
   * Add the lists and the numbers of a value from the Site_Data, as the class notes.
   *
   * :param source: Where the value came from, such as "website_get_restaurant_state",
   *   the tool that returned it. Each list keeps it, and it names a list at the top of
   *   the value.
   * :param value: The value: parsed JSON, or a tool result's text. A text that holds a
   *   JSON object or array is read as that JSON; any other text brings only its numbers.
   * :return: The lists the value brought, as listsIn() gives them.
   */
  add(source, value) {
    const data = DataIndex.parsed(value);
    const found = DataIndex.scan(data, source);
    DataIndex.addNumbers(data, this.numbers);
    this.adds += 1;
    for (const name of found.empty) {
      if (!found.names.has(name)) {
        this.entries.delete(name);
      }
    }
    found.lists.forEach((list, rank) => {
      // A list that replaces another takes the newest place.
      this.entries.delete(list.name);
      this.entries.set(list.name, {list: list, add: this.adds, rank: rank});
    });
    while (this.entries.size > DataIndex.MAX_LISTS) {
      this.entries.delete(this.oldest());
    }
    return found.lists;
  }

  /**
   * Find the lists that add() takes from a value, without changing the index.
   *
   * They depend on the value and the source alone, never on what the index holds, so a
   * note written from them is the same text each time NoKey reads the conversation again.
   *
   * :param value: The value, as add() takes it.
   * :param source: Its source, as add() takes it, which names a list at the top of the
   *   value. Pass the same source as to add(), or such a list is named UNNAMED.
   * :return: The value's lists, at most MAX_LISTS, each as list() gives it, in the order
   *   the class notes: the shallowest first.
   */
  listsIn(value, source = "") {
    return DataIndex.scan(DataIndex.parsed(value), source).lists;
  }

  /**
   * Tell whether the index holds no list. Numbers alone do not count.
   *
   * :return: True when it holds none.
   */
  isEmpty() {
    return this.entries.size === 0;
  }

  /**
   * Give the index's lists.
   *
   * :return: The lists, by the add() that brought each, the oldest first, then in that
   *   add's order. They are the index's own: read them, but do not change them.
   */
  lists() {
    return [...this.entries.values()].map((entry) => entry.list);
  }

  /**
   * Give one list.
   *
   * :param name: The list's name, such as "menu" or "cart.lines".
   * :return: {name, source, records, fields}, as RecordFields.makeList() makes it, or
   *   null when the index holds no list of that name.
   */
  list(name) {
    return this.entries.get(name)?.list ?? null;
  }

  /**
   * Give the Record_Name of every record in the index's lists, as
   * RecordFields.recordName() reads it.
   *
   * :return: The names, once each, in the order of lists() and of their records.
   */
  recordNames() {
    const names = new Set();
    for (const list of this.lists()) {
      for (const record of list.records) {
        const name = RecordFields.recordName(record);
        if (name !== null) {
          names.add(name);
        }
      }
    }
    return [...names];
  }

  /**
   * Find the records with a Record_Name, in every list.
   *
   * :param name: The Record_Name, exactly as recordNames() gives it.
   * :return: [{list, record}] in the order of lists() and of their records: list is the
   *   list's name, and record the record as the list holds it. [] when none has it.
   */
  recordsNamed(name) {
    const found = [];
    for (const list of this.lists()) {
      for (const record of list.records) {
        if (RecordFields.recordName(record) === name) {
          found.push({list: list.name, record: record});
        }
      }
    }
    return found;
  }

  /**
   * Give every number in the values added so far, for the reply check's rule that an
   * amount must appear in the Site_Data: each finite number in them, and each number that
   * Numbers.all() finds in their texts, at any depth, in lists or not. So the values of
   * number fields and amount fields are among them. The numbers of records past
   * MAX_RECORDS, of texts that are not JSON, and of lists that were replaced, removed or
   * dropped stay known, since the conversation saw them.
   *
   * :return: A new Set of the numbers.
   */
  knownNumbers() {
    return new Set(this.numbers);
  }

  /**
   * Describe the index in brief, as plain JSON, for NoKey.steps and the
   * Evaluation_Harness.
   *
   * :return: {lists, knownNumbers}: lists holds {name, source, records, fields} for each
   *   list, in the order of lists(), with records the number of records and fields each
   *   field as "name: kind", such as "price: number"; knownNumbers is how many numbers
   *   the index knows.
   */
  summary() {
    return {
      lists: this.lists().map((list) => ({
        name: list.name,
        source: list.source,
        records: list.records.length,
        fields: list.fields.map((field) => `${field.name}: ${field.kind}`),
      })),
      knownNumbers: this.numbers.size,
    };
  }

  /**
   * Choose the list to drop first: of the oldest add(), the last of its lists.
   *
   * :return: The list's name.
   */
  oldest() {
    let found = null;
    for (const [name, entry] of this.entries) {
      if (found === null || entry.add < found.add || (entry.add === found.add && entry.rank > found.rank)) {
        found = {name: name, add: entry.add, rank: entry.rank};
      }
    }
    return found.name;
  }

  /**
   * Read a value as add() does: a text that holds a JSON object or array is parsed.
   *
   * :param value: The value.
   * :return: The parsed JSON, or the value as it was.
   */
  static parsed(value) {
    if (typeof value !== "string" || !/^\s*[[{]/.test(value)) {
      return value;
    }
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  /**
   * Find a value's lists, and the names of its empty arrays, as the class notes.
   *
   * :param value: The value, parsed.
   * :param source: Its source.
   * :return: {lists, names, empty}: lists as listsIn() gives them; names, a Set of the
   *   names of all the value's lists, those past MAX_LISTS too; and empty, a Set of the
   *   names of its empty arrays.
   */
  static scan(value, source) {
    const origin = String(source ?? "");
    const found = new Map();
    const empty = new Set();
    let order = 0;
    const visit = (node, path) => {
      if (Array.isArray(node)) {
        if (node.length === 0) {
          empty.add(DataIndex.nameOf(path, origin));
        } else if (node.every((item) => RecordFields.isPlainObject(item))) {
          const name = DataIndex.nameOf(path, origin);
          found.delete(name);
          found.set(name, {name: name, depth: DataIndex.kept(path).length, order: order, items: node});
          order += 1;
        } else {
          node.forEach((item, index) => visit(item, [...path, String(index)]));
        }
      } else if (RecordFields.isPlainObject(node)) {
        for (const [key, item] of Object.entries(node)) {
          visit(item, [...path, key]);
        }
      }
    };
    visit(value, []);
    const lists = [...found.values()]
      .sort((a, b) => a.depth - b.depth || a.order - b.order)
      .slice(0, DataIndex.MAX_LISTS)
      .map((item) => RecordFields.makeList(item.name, origin, item.items));
    return {lists: lists, names: new Set(found.keys()), empty: empty};
  }

  /**
   * The parts of a path that a list's name keeps: all but the wrapper keys.
   *
   * :param path: The keys and array indexes, as texts.
   * :return: The parts kept.
   */
  static kept(path) {
    return path.filter((part) => !DataIndex.WRAPPERS.includes(part));
  }

  /**
   * Name a list by its path, as the class notes.
   *
   * :param path: The list's keys and array indexes, as texts.
   * :param source: The value's source, as a text.
   * :return: The name.
   */
  static nameOf(path, source) {
    const name = DataIndex.kept(path).join(".");
    return name !== "" ? name : source || DataIndex.UNNAMED;
  }

  /**
   * Add every number in a value to a set: each finite number, and each number that
   * Numbers.all() finds in each text, at any depth.
   *
   * :param value: The value.
   * :param numbers: The set.
   */
  static addNumbers(value, numbers) {
    if (typeof value === "number") {
      if (Number.isFinite(value)) {
        numbers.add(value);
      }
    } else if (typeof value === "string") {
      for (const number of Numbers.all(value)) {
        numbers.add(number);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) {
        DataIndex.addNumbers(item, numbers);
      }
    } else if (RecordFields.isPlainObject(value)) {
      for (const item of Object.values(value)) {
        DataIndex.addNumbers(item, numbers);
      }
    }
  }
}
