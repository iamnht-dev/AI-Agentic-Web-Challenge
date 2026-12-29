// The values in the model's calls of site tools that nobody gave the conversation, with
// no browser dependencies so Node tests can run it.
//
// Asked about a booking, a 1.7B model sometimes calls the site's look-up tool with a code
// it made up, such as "TW-1234", "reserved" or "Cancellation", then tells the visitor
// that nothing was found. A value like that is short and code-like, and appears in
// nothing the visitor, the site or the page gave. This module finds such values. It reads
// no wording for its meaning (Requirement 1.1): it only looks for a value's letters and
// digits in the texts the conversation holds.
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * Finds the code-like values of site tool calls that appear in no given text.
 *
 * A string value is code-like when, trimmed, it has at most MAX_CHARS characters, a
 * letter or a digit, and is not a number that Numbers.parse() reads, nor a date or a
 * time (DATE_TIME), since those are worked out from what the visitor says; and it either
 * has no white space, as "TW-1234", "garden" or "reserved", or has at most MIXED_CHARS
 * characters with a letter and a digit or a separator, as "TW 4821". Longer texts with
 * spaces, as a request to a partner or a name with a space, are free text, which the
 * model writes in its own words.
 *
 * A value is given when its key(), the letters and digits alone, folded, runs from the
 * start of a word to the end of one in a given text (holds()): a visitor message, a tool
 * result, a note from the page or the site's data read ahead; or is the key of a value
 * that the called tool's argument schema lists in enum, const or default. So "tw-4821"
 * is given by a visitor who wrote "TW 4821", and "garden" by a result that holds "id":
 * "garden"; "reserved" is not given by "preserved". The site's instructions and a tool's
 * descriptions give no values: a code copied from "such as HT-3MVK" is made up, and so
 * is "Cancellation", though the instructions use the word.
 */
export class GivenValues {
  /**
   * The longest code-like value, and the longest one with white space in it.
   */
  static MAX_CHARS = 40;
  static MIXED_CHARS = 20;

  /**
   * Dates and times, as in "2027-10-18", "18/10/2027", "2027-10-18T19:00" or "7:30 pm".
   */
  static DATE_TIME = /^(?:(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?|\d{1,2}[:h]\d{2}(?::\d{2})?(?:\s?[ap]\.?m\.?)?)$/i;

  /**
   * The note after a call with values nobody gave. The values follow it.
   */
  static NOTE = "Nobody gave the value you put in that call: not the visitor, not the site's data. Do not guess a code, a name or any other value. Reply to the visitor now and ask for it, or call a tool that gives it.";

  /**
   * Give the key a value is compared by: its letters and digits, with the accents of
   * Latin letters gone and in small letters.
   *
   * :param text: The text, or any value, which is read as text.
   * :return: The key, "" when it has no letter or digit.
   */
  static key(text) {
    return String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
      .toLowerCase().replace(/đ/g, "d").replace(/[^\p{L}\p{N}]+/gu, "");
  }

  /**
   * Tell whether a value is code-like, as the class notes.
   *
   * :param value: A value of a call's arguments.
   * :return: True for a code-like string.
   */
  static codeLike(value) {
    if (typeof value !== "string") {
      return false;
    }
    const text = value.trim();
    if (text.length > GivenValues.MAX_CHARS || !/[\p{L}\p{N}]/u.test(text)
      || Numbers.parse(text) !== null || GivenValues.DATE_TIME.test(text)) {
      return false;
    }
    if (!/\s/u.test(text)) {
      return true;
    }
    return text.length <= GivenValues.MIXED_CHARS && /\p{L}/u.test(text) && /[\p{N}\-_/#.:]/u.test(text);
  }

  /**
   * Give the words of the given texts, once per request, for invented(): each text folded
   * as key() folds it, with one space for each run of other characters and around each
   * character of a script written without spaces (Han, Hiragana, Katakana, Hangul), and
   * a space at both ends.
   *
   * :param texts: The texts, or any values, which are read as text; JSON for objects.
   * :return: The words, as one text, such as " id garden name garden room ".
   */
  static keys(texts) {
    const words = (texts ?? []).map((text) => (typeof text === "string" ? text : JSON.stringify(text ?? "")))
      .map((text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/đ/g, "d")
        .replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu, " $& ").replace(/[^\p{L}\p{N}]+/gu, " ").trim())
      .filter((text) => text !== "");
    return ` ${words.join(" ")} `;
  }

  /**
   * Tell whether the given words hold a value: its key(), from the start of a word to the
   * end of one, with or without spaces between its characters. So "TW-4821" is in
   * " tw 4821 ", and "reserved" is not in " preserved ".
   *
   * :param words: The given words, from keys().
   * :param key: The value's key().
   * :return: True when they hold it.
   */
  static holds(words, key) {
    return new RegExp(` ${[...key].join(" ?")} `, "u").test(words);
  }

  /**
   * Give the keys of the values an argument schema lists, at any depth: in enum, const
   * and default.
   *
   * :param schema: A JSON schema, or anything else.
   * :param keys: The Set the keys go into.
   * :return: The Set.
   */
  static schemaKeys(schema, keys = new Set()) {
    if (Array.isArray(schema)) {
      schema.forEach((entry) => GivenValues.schemaKeys(entry, keys));
    } else if (RecordFields.isPlainObject(schema)) {
      for (const [word, value] of Object.entries(schema)) {
        if (word === "enum" || word === "const" || word === "default") {
          [value].flat().forEach((entry) => keys.add(GivenValues.key(entry)));
        } else if (typeof value === "object" && value !== null) {
          GivenValues.schemaKeys(value, keys);
        }
      }
    }
    return keys;
  }

  /**
   * Find the code-like values of calls that nobody gave, as the class notes.
   *
   * :param calls: The calls, as AnswerReader.read() gives them: [{name, arguments}].
   * :param tools: The request's tools, as function definitions with parameters.
   * :param given: The words of the given texts, from keys().
   * :return: [{tool, argument, value}], in the calls' order, with argument the value's
   *   path, such as "code" or "items[0].id".
   */
  static invented(calls, tools, given) {
    const found = [];
    for (const call of calls ?? []) {
      const tool = (tools ?? []).find((fn) => fn?.name === call?.name);
      const listed = GivenValues.schemaKeys(tool?.parameters);
      const visit = (value, path) => {
        if (Array.isArray(value)) {
          value.forEach((entry, at) => visit(entry, `${path}[${at}]`));
        } else if (RecordFields.isPlainObject(value)) {
          Object.entries(value).forEach(([name, entry]) => visit(entry, path === "" ? name : `${path}.${name}`));
        } else if (GivenValues.codeLike(value)) {
          const key = GivenValues.key(value);
          if (!listed.has(key) && !GivenValues.holds(String(given ?? ""), key)) {
            found.push({tool: call.name, argument: path, value: value});
          }
        }
      };
      visit(call?.arguments ?? {}, "");
    }
    return found;
  }

  /**
   * Write the note after a call with values nobody gave: NOTE, then each value.
   *
   * :param found: The values, from invented().
   * :return: The note, such as NOTE, then "- website_look_up_booking code: "TW-1234"".
   */
  static note(found) {
    return [GivenValues.NOTE, ...found.map((item) => `- ${item.tool} ${item.argument}: ${JSON.stringify(item.value)}`)].join("\n");
  }
}
