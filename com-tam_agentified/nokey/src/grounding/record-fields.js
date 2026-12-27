// The records and fields of a Data_Index list, with no browser dependencies so Node tests
// can run it.
//
// Sites write their records as their pages show them: texts, numbers and booleans, with
// nested objects and arrays. A list keeps a flat copy of each record, with one value per
// field, and gives each field a kind, which tells nokey_lookup how it may filter and sort
// by it. Money in a text, such as "$145.00 a night, $175.00 on Friday and Saturday
// nights", also becomes number fields.
import { Numbers } from "./numbers.js";

/**
 * Makes the records and fields of a Data_Index list, and reads them.
 *
 * Records. A list holds flat copies of the first MAX_RECORDS records of its array, in
 * their order, as flat() writes them. A nested object's fields become fields of the
 * record, and an array becomes one text, so an array inside a record is never a list.
 *
 * Fields. A list's own fields are the keys of its flat records, in the order in which
 * Object.keys() first gives them, record by record. A value is missing when the record
 * has no such key, or holds null or a text of white space only. A field with no present
 * value is left out. Its present values decide its kind:
 *
 * - "boolean": every value is true or false.
 * - "number": every value is a number, or a text that Numbers.parse() reads as one, such
 *   as "45.000 ₫" or "1 200".
 * - "choice": at most CHOICE_VALUES distinct values, compared as String() writes them,
 *   each at most CHOICE_LENGTH long, as a string's length counts. The field's values
 *   hold them in the order they first appear.
 * - "text": any other values.
 *
 * Amount fields (Requirement 3.11). A choice or text field F gets the number fields
 * "F.amount1" to "F.amountN" when at least AMOUNT_PERCENT percent of the list's records
 * hold a Money_Amount in F: a text in which Numbers.moneyAmounts() finds one or more. N
 * is the most amounts that one record's F holds, and at most MAX_AMOUNTS. The value of
 * "F.amountK" is the value of the Kth amount in F, so a record with fewer amounts has
 * none for it. An amount field is {name, kind: "number", from: F, position: K}. A field
 * whose every value is one number, such as "45.000 ₫", is a number field and gets no
 * amount fields. An amount field whose name is a key of the records is left out.
 *
 * A list has at most MAX_FIELDS fields: its own fields first, then the amount fields of
 * the own fields it kept, in the order of the fields they come from.
 */
export class RecordFields {
  /**
   * The most records a list holds: the first ones of its array.
   */
  static MAX_RECORDS = 200;

  /**
   * The most fields a list has, amount fields included.
   */
  static MAX_FIELDS = 40;

  /**
   * The most distinct values of a choice field, and the most characters in each.
   */
  static CHOICE_VALUES = 8;
  static CHOICE_LENGTH = 60;

  /**
   * The share of a list's records, in percent, that must hold a Money_Amount in a field
   * for the field to get amount fields, and the most amount fields one field gets.
   */
  static AMOUNT_PERCENT = 80;
  static MAX_AMOUNTS = 3;

  /**
   * The fields that give a record its Record_Name, in the order they are tried.
   */
  static NAME_KEYS = ["name", "title", "label", "id"];

  /**
   * Make a list from an array of records, as the class notes.
   *
   * :param name: The list's name.
   * :param source: Where the records came from, such as the tool that returned them.
   * :param items: The records: plain objects, as the site wrote them.
   * :return: {name, source, records, fields}: records holds the flat copies, and fields
   *   holds {name, kind}, with values for a choice field, and from and position for an
   *   amount field.
   */
  static makeList(name, source, items) {
    const records = items.slice(0, RecordFields.MAX_RECORDS).map((item) => RecordFields.flat(item));
    return {name: name, source: source, records: records, fields: RecordFields.fieldsOf(records)};
  }

  /**
   * Read a field of a record as its kind reads it: a boolean for a boolean field; for a
   * number field, the number that Numbers.parse() reads; for an amount field, the value
   * of the amount at its position in the field it comes from; and for a choice or text
   * field, the value as String() writes it, which is one of a choice field's values.
   *
   * :param record: A record, as the list holds it.
   * :param field: One of the list's fields.
   * :return: The value, or null when the record has none for the field.
   */
  static value(record, field) {
    if (field.from !== undefined) {
      const text = RecordFields.own(record, field.from);
      return typeof text === "string" ? Numbers.moneyAmounts(text)[field.position - 1]?.value ?? null : null;
    }
    const value = RecordFields.own(record, field.name);
    if (RecordFields.isMissing(value)) {
      return null;
    }
    if (field.kind === "number") {
      return Numbers.parse(value);
    }
    if (field.kind === "boolean") {
      return typeof value === "boolean" ? value : null;
    }
    return String(value);
  }

  /**
   * Give a record's Record_Name: the first of its name, title, label and id fields
   * (NAME_KEYS) that holds a text other than white space, without the white space around
   * it. A number names nothing, so a record whose only name field is {id: 7} has none.
   *
   * :param record: A record, as a list holds it or as the site wrote it.
   * :return: The name, or null when the record has none.
   */
  static recordName(record) {
    for (const key of RecordFields.NAME_KEYS) {
      const value = RecordFields.own(record, key);
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim();
      }
    }
    return null;
  }

  /**
   * Copy a record as a list holds it, with one value per field: a text, a boolean or null
   * as it is; a finite number as it is, and any other number as null, as in JSON; the
   * fields of a plain object under "<key>.<field>", at any depth; and an array as one
   * text, as textOf() writes it. Any other value, such as undefined, is left out.
   *
   * :param record: The record, a plain object.
   * :return: The flat copy: {"name": "Garden Room", "prices.adult": "$38.00",
   *   "amenities": "Private patio, Kitchenette"}, with the record's keys in its order.
   */
  static flat(record) {
    const flat = {};
    const put = (key, value) => {
      if (RecordFields.isPlainObject(value)) {
        for (const [inner, item] of Object.entries(value)) {
          put(`${key}.${inner}`, item);
        }
      } else if (Array.isArray(value)) {
        RecordFields.setOwn(flat, key, RecordFields.textOf(value));
      } else if (typeof value === "number") {
        RecordFields.setOwn(flat, key, Number.isFinite(value) ? value : null);
      } else if (value === null || typeof value === "string" || typeof value === "boolean") {
        RecordFields.setOwn(flat, key, value);
      }
    };
    for (const [key, value] of Object.entries(record)) {
      put(key, value);
    }
    return flat;
  }

  /**
   * Write a value as one text, for a field: a text as it is; a finite number or a boolean
   * as String() writes it; an array's items joined with ", " when none is an object or an
   * array, and with "; " otherwise; and a plain object's fields as "key: text", joined
   * with ", ". Parts with no text are left out, and null, or any other value, has none.
   *
   * :param value: The value, such as [{time: "10:00"}, {time: "14:00"}], which gives
   *   "time: 10:00; time: 14:00".
   * :return: The text, or "" for nothing.
   */
  static textOf(value) {
    if (Array.isArray(value)) {
      const scalars = value.every((item) => item === null || typeof item !== "object");
      return value.map((item) => RecordFields.textOf(item)).filter((text) => text !== "").join(scalars ? ", " : "; ");
    }
    if (RecordFields.isPlainObject(value)) {
      const parts = [];
      for (const [key, item] of Object.entries(value)) {
        const text = RecordFields.textOf(item);
        if (text !== "") {
          parts.push(`${key}: ${text}`);
        }
      }
      return parts.join(", ");
    }
    if (typeof value === "string") {
      return value;
    }
    return (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" ? String(value) : "";
  }

  /**
   * Give a list's fields with their kinds, then its amount fields, as the class notes.
   *
   * :param records: The list's records, flat.
   * :return: The fields.
   */
  static fieldsOf(records) {
    const keys = new Set();
    for (const record of records) {
      for (const key of Object.keys(record)) {
        keys.add(key);
      }
    }
    const fields = [];
    for (const key of keys) {
      if (fields.length === RecordFields.MAX_FIELDS) {
        break;
      }
      const present = records.map((record) => RecordFields.own(record, key)).filter((value) => !RecordFields.isMissing(value));
      if (present.length > 0) {
        fields.push(RecordFields.kindOf(key, present));
      }
    }
    for (const field of fields.filter((item) => item.kind === "choice" || item.kind === "text")) {
      for (const amount of RecordFields.amountFields(field.name, records)) {
        if (fields.length < RecordFields.MAX_FIELDS && !keys.has(amount.name)) {
          fields.push(amount);
        }
      }
    }
    return fields;
  }

  /**
   * Choose a field's kind from its present values, as the class notes.
   *
   * :param name: The field's name.
   * :param values: Its present values, one or more.
   * :return: The field: {name, kind}, with values for a choice field.
   */
  static kindOf(name, values) {
    if (values.every((value) => typeof value === "boolean")) {
      return {name: name, kind: "boolean"};
    }
    if (values.every((value) => Numbers.parse(value) !== null)) {
      return {name: name, kind: "number"};
    }
    const texts = [...new Set(values.map((value) => String(value)))];
    if (texts.length <= RecordFields.CHOICE_VALUES && texts.every((text) => text.length <= RecordFields.CHOICE_LENGTH)) {
      return {name: name, kind: "choice", values: texts};
    }
    return {name: name, kind: "text"};
  }

  /**
   * Give the amount fields of a choice or text field, as the class notes. The share
   * counts every record of the list, those that lack the field too.
   *
   * :param name: The field's name.
   * :param records: The list's records, flat.
   * :return: The amount fields, in order, or none when too few records hold an amount.
   */
  static amountFields(name, records) {
    let holding = 0;
    let most = 0;
    for (const record of records) {
      const text = RecordFields.own(record, name);
      const count = typeof text === "string" ? Numbers.moneyAmounts(text).length : 0;
      holding += count > 0 ? 1 : 0;
      most = Math.max(most, count);
    }
    const fields = [];
    if (holding > 0 && 100 * holding >= RecordFields.AMOUNT_PERCENT * records.length) {
      for (let position = 1; position <= Math.min(most, RecordFields.MAX_AMOUNTS); position += 1) {
        fields.push({name: `${name}.amount${position}`, kind: "number", from: name, position: position});
      }
    }
    return fields;
  }

  /**
   * Tell whether a field's value is missing: absent, null, or a text of white space only.
   *
   * :param value: The value.
   * :return: True when it is missing.
   */
  static isMissing(value) {
    return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
  }

  /**
   * Tell whether a value is a plain object, as JSON.parse() makes them.
   *
   * :param value: The value.
   * :return: True for a plain object.
   */
  static isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  /**
   * Read an object's own field, never one it inherits, such as "constructor".
   *
   * :param object: The object, or any value.
   * :param key: The field's name.
   * :return: The field's value, or undefined.
   */
  static own(object, key) {
    return RecordFields.isPlainObject(object) && Object.hasOwn(object, key) ? object[key] : undefined;
  }

  /**
   * Set an object's own field, even one named "__proto__", which plain assignment would
   * take as the object's prototype.
   *
   * :param object: The object.
   * :param key: The field's name.
   * :param value: The value.
   */
  static setOwn(object, key, value) {
    Object.defineProperty(object, key, {value: value, enumerable: true, writable: true, configurable: true});
  }
}
