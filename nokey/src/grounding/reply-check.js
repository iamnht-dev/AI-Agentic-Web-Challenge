// The Reply_Check: the Record_Names and the Money_Amounts in a reply, checked against
// the site's data before the Visitor sees the reply, with no browser dependencies so
// Node tests can run it.
//
// A 1.7B model copies names and prices from tool results well, but it sometimes names a
// record that a lookup left out, or writes one dish's price next to another dish. The
// responder checks each reply here. It replaces a reply that names records a lookup did
// not return, and asks the model once more, with the site's values, when an amount is
// wrong.
import { DataIndex } from "./data-index.js";
import { Lookup } from "./lookup.js";
import { Numbers } from "./numbers.js";
import { RecordFields } from "./record-fields.js";

/**
 * Finds the Record_Names a reply mentions, and checks its Money_Amounts against the
 * site's data (Requirement 4).
 *
 * Names. A text mentions a name where the name appears in it once both are folded as
 * Lookup.fold() folds them, so lookups and checks compare alike: letter case, the
 * accents of Latin letters, "đ" against "d" and runs of white space do not count.
 *
 * - A name never spans two lines.
 * - A name counts only at word edges. Where it starts or ends with a character that
 *   continues a word (WORD_CHAR), the character next to it in the text must not
 *   continue a word. So "Tea" is not in "Steak" and "7 Up" is not in "17 Up", but
 *   "Trà đá" is in "Trà đáは3.000 ₫です". A name in Chinese characters, kana or Hangul
 *   needs no edges, since those scripts put no space before the next word.
 * - Longer names are found first, and a shorter name inside a text that a longer name
 *   took does not count. So "Trà đá chanh" mentions "Trà đá chanh" and not "Trà đá".
 * - Names that fold to the same text count as one name, the first of them.
 *
 * Amounts. check() reads each Money_Amount of the reply, as Numbers.moneyAmounts() finds
 * it, and marks it wrong by either of two rules:
 *
 * - The line rule (Requirement 4.4): its line mentions exactly one Record_Name, and the
 *   amount matches no value of the records with that name. A record's values are every
 *   number it holds, as DataIndex.addNumbers() reads them: its numbers and the numbers
 *   in its texts. So they hold its number and amount fields, and also the amounts in a
 *   text field of a list under the 80 percent threshold, which has no amount fields.
 * - The existence rule (Requirement 4.5): the amount matches none of the known numbers,
 *   those of the Site_Data and of the Visitor's messages.
 *
 * An amount matches a set of numbers when the set holds the amount, or 100 times it,
 * for sites that keep prices in cents: "$12.50" matches 1250. An amount on a line that
 * mentions no name, or two or more, meets only the existence rule.
 */
export class ReplyCheck {
  /**
   * The scripts that put no space between words, or in Korean before a particle, as a
   * regular expression's source: Chinese characters, Hiragana, Katakana, Hangul, Thai,
   * Lao, Khmer and Myanmar, with the marks they share, such as the long vowel mark "ー".
   */
  static UNSPACED = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]`;

  /**
   * One character that continues a word: a letter, a mark or a digit of a script that
   * puts spaces between words, such as Latin, Greek or Cyrillic.
   */
  static WORD_CHAR = new RegExp(String.raw`^(?!${ReplyCheck.UNSPACED})[\p{L}\p{M}\p{N}]$`, "u");

  /**
   * Find the names that a text mentions, as the class notes (Requirement 4.1).
   *
   * :param text: The text, such as a reply, or any value, which is read as text.
   * :param names: The names to look for, such as DataIndex.recordNames() gives them.
   *   Names that fold to "" are left out.
   * :return: The names mentioned, once each, as names writes them, in the order of
   *   their first mention: line by line, then from the start of the line. Of names that
   *   fold alike, the first in names stands for all of them.
   */
  static mentions(text, names) {
    return ReplyCheck.found(text, ReplyCheck.matchers(names));
  }

  /**
   * Check a reply against the site's data, as the class notes (Requirements 4.1, 4.4 and
   * 4.5), before the Visitor sees it.
   *
   * :param reply: The reply's text.
   * :param context: {index, lookupNames, knownNumbers, visitorNumbers}, each optional:
   *   index, the Data_Index, whose Record_Names the reply may mention and whose records
   *   give the line rule its values; lookupNames, the Record_Names that the Turn's
   *   lookups returned, or null or undefined when no lookup ran; knownNumbers, the
   *   numbers of the Site_Data, used as given, or index.knownNumbers() when null or
   *   undefined; visitorNumbers, the numbers of the Visitor's messages, as
   *   Numbers.all() finds them. The known numbers are both sets together. The number
   *   sets may be any iterables, such as a Set or an array.
   * :return: {names, strayNames, wrongAmounts}:
   *   - names: the Record_Names the reply mentions, as mentions() gives them, for
   *     correctionNote().
   *   - strayNames: the names that fold like no name of lookupNames, in the order of
   *     names (Requirement 4.2). They are all the names when the lookups returned no
   *     record, and none when no lookup ran.
   *   - wrongAmounts: [{text, value, record, expected}], one per amount marked wrong, in
   *     the order of the reply: text and value as Numbers.moneyAmounts() gives them;
   *     record, the one name on the amount's line when the line rule marked it, or null
   *     when only the existence rule did; expected, the values of the records with that
   *     name, in the order of the index's lists, of their records and of the records'
   *     fields, or [] when record is null.
   *   For example, {names: ["Cơm tấm chay"], strayNames: ["Cơm tấm chay"],
   *   wrongAmounts: [{text: "45.000 ₫", value: 45000, record: "Cơm tấm chay",
   *   expected: [40000]}]}.
   */
  static check(reply, {index = null, lookupNames = null, knownNumbers = null, visitorNumbers = null} = {}) {
    const text = String(reply ?? "");
    const matchers = ReplyCheck.matchers(index?.recordNames() ?? []);
    const names = ReplyCheck.found(text, matchers);
    let strayNames = [];
    if (lookupNames !== null && lookupNames !== undefined) {
      const returned = new Set([...lookupNames].map((name) => Lookup.fold(name)));
      strayNames = names.filter((name) => !returned.has(Lookup.fold(name)));
    }
    const known = new Set(knownNumbers ?? index?.knownNumbers() ?? []);
    for (const number of visitorNumbers ?? []) {
      known.add(number);
    }
    // The names on each line, and the values of each name, found once per check.
    const lineNames = new Map();
    const values = new Map();
    const wrongAmounts = [];
    for (const amount of Numbers.moneyAmounts(text)) {
      if (!lineNames.has(amount.line)) {
        lineNames.set(amount.line, ReplyCheck.found(amount.line, matchers));
      }
      const onLine = lineNames.get(amount.line);
      let record = null;
      if (onLine.length === 1) {
        if (!values.has(onLine[0])) {
          values.set(onLine[0], ReplyCheck.valuesOf(index, onLine[0]));
        }
        record = ReplyCheck.matches(values.get(onLine[0]), amount.value) ? null : onLine[0];
      }
      if (record !== null || !ReplyCheck.matches(known, amount.value)) {
        const expected = record === null ? [] : [...values.get(record)];
        wrongAmounts.push({text: amount.text, value: amount.value, record: record, expected: expected});
      }
    }
    return {names: names, strayNames: strayNames, wrongAmounts: wrongAmounts};
  }

  /**
   * Write the note that asks the model once more for a reply with a wrong amount
   * (Requirement 4.6). It names the wrong amounts, then gives the site's values for the
   * records the reply names: each record with a Record_Name that folds like one of the
   * verdict's names or records, under its list's name, as a lookup's result writes a
   * record. For example:
   *
   *   Your reply has amounts that do not match the site's data: 45.000 ₫ for Cơm tấm chay.
   *   The site's values for the records your reply names:
   *   menu:
   *   - Cơm tấm chay; price: 40.000 ₫; category: rice; spicy: false
   *   Write your reply again with the site's values, and leave out any amount that the site's data does not give.
   *
   * An amount that only the existence rule marked has no "for". The amounts are named
   * once each, in the reply's order. With no record found, the values and the line
   * before them are left out.
   *
   * :param verdict: A result of check(). A verdict with no names gives the values of the
   *   records of its wrong amounts.
   * :param index: The Data_Index the verdict came from, or null.
   * :return: The note, one line per record, or "" when the verdict has no wrong amount.
   */
  static correctionNote(verdict, index) {
    const wrong = verdict?.wrongAmounts ?? [];
    if (wrong.length === 0) {
      return "";
    }
    const amounts = new Set(wrong.map((amount) => (typeof amount.record === "string" ? `${amount.text} for ${amount.record}` : amount.text)));
    const lines = [`Your reply has amounts that do not match the site's data: ${[...amounts].join("; ")}.`];
    const named = [...(verdict.names ?? []), ...wrong.map((amount) => amount.record)].filter((name) => typeof name === "string");
    let list = null;
    for (const item of ReplyCheck.recordsFolded(index, new Set(named.map((name) => Lookup.fold(name))))) {
      if (list === null) {
        lines.push("The site's values for the records your reply names:");
      }
      if (item.list !== list) {
        list = item.list;
        lines.push(`${list.name}:`);
      }
      lines.push(Lookup.recordLine(item.record, list.fields));
    }
    lines.push("Write your reply again with the site's values, and leave out any amount that the site's data does not give.");
    return lines.join("\n");
  }

  /**
   * Prepare names for found(): fold each once, and order them longest first.
   *
   * :param names: The names, or null for none.
   * :return: [{key, name, start, end}] by the length of key, the longest first, and
   *   otherwise in the order of names: key is the folded name; name is the first name
   *   that folds to it; start and end tell whether its first and its last character
   *   continue a word, so that the text next to that side must not.
   */
  static matchers(names) {
    const byKey = new Map();
    for (const name of names ?? []) {
      const key = Lookup.fold(name);
      if (key !== "" && !byKey.has(key)) {
        const chars = [...key];
        byKey.set(key, {
          key: key,
          name: name,
          start: ReplyCheck.continuesWord(chars[0]),
          end: ReplyCheck.continuesWord(chars[chars.length - 1]),
        });
      }
    }
    // Array.prototype.sort is stable, so names of the same length keep their order.
    return [...byKey.values()].sort((a, b) => b.key.length - a.key.length);
  }

  /**
   * Find the names a text mentions, as mentions() does, with names that matchers()
   * prepared.
   *
   * Each line is folded, then each name, the longest first, takes every place where its
   * key stands at word edges and overlaps no place that a name took before it.
   *
   * :param text: The text, or any value, which is read as text.
   * :param matchers: The names, as matchers() gives them.
   * :return: The names that took a place, once each, in the order of their first place.
   */
  static found(text, matchers) {
    const hits = [];
    String(text ?? "").split(Numbers.LINE_BREAK).forEach((line, row) => {
      const folded = Lookup.fold(line);
      const taken = [];
      for (const matcher of matchers) {
        for (let at = folded.indexOf(matcher.key); at !== -1; at = folded.indexOf(matcher.key, at + 1)) {
          const end = at + matcher.key.length;
          const free = taken.every(([from, to]) => end <= from || to <= at);
          if (free && ReplyCheck.atEdges(folded, at, end, matcher)) {
            taken.push([at, end]);
            hits.push({row: row, at: at, name: matcher.name});
          }
        }
      }
    });
    hits.sort((a, b) => a.row - b.row || a.at - b.at);
    return [...new Set(hits.map((hit) => hit.name))];
  }

  /**
   * Tell whether a name's place in a folded line stands at word edges, as the class
   * notes.
   *
   * :param folded: The folded line.
   * :param at: Where the name's key starts in it.
   * :param end: Where the key ends, just after its last character.
   * :param matcher: The name, as matchers() gives it.
   * :return: True when no side that needs an edge touches a character that continues a
   *   word.
   */
  static atEdges(folded, at, end, matcher) {
    // Two code units hold the character next to each side, even one outside the BMP.
    const before = [...folded.slice(Math.max(0, at - 2), at)].pop();
    const after = [...folded.slice(end, end + 2)][0];
    return !(matcher.start && ReplyCheck.continuesWord(before)) && !(matcher.end && ReplyCheck.continuesWord(after));
  }

  /**
   * Tell whether a character continues a word, as WORD_CHAR notes.
   *
   * :param char: One character, or undefined at the start or the end of a line.
   * :return: True when it continues a word.
   */
  static continuesWord(char) {
    return char !== undefined && ReplyCheck.WORD_CHAR.test(char);
  }

  /**
   * Give the values of the records with a Record_Name, for the line rule: every number
   * they hold, as DataIndex.addNumbers() reads them.
   *
   * :param index: The Data_Index, or null.
   * :param name: The name. Records whose Record_Name folds like it count too, since
   *   found() takes such names as one.
   * :return: A Set of the numbers, in the order of the index's lists, of their records,
   *   and of the records' fields.
   */
  static valuesOf(index, name) {
    const key = Lookup.fold(name);
    const values = new Set();
    for (const record of ReplyCheck.recordsFolded(index, new Set([key]))) {
      DataIndex.addNumbers(record.record, values);
    }
    return values;
  }

  /**
   * Find the records whose Record_Name folds to one of some keys.
   *
   * :param index: The Data_Index, or null.
   * :param keys: A Set of folded names.
   * :return: [{list, record}] in the order of the index's lists and of their records:
   *   list is the list, as index.list() gives it, and record the record, as the list
   *   holds it.
   */
  static recordsFolded(index, keys) {
    const found = [];
    for (const list of index?.lists() ?? []) {
      for (const record of list.records) {
        const name = RecordFields.recordName(record);
        if (name !== null && keys.has(Lookup.fold(name))) {
          found.push({list: list, record: record});
        }
      }
    }
    return found;
  }

  /**
   * Tell whether an amount matches a set of numbers: the set holds the amount, or 100
   * times it, as cents() gives it.
   *
   * :param numbers: The Set of numbers.
   * :param value: The amount's value.
   * :return: True when it matches.
   */
  static matches(numbers, value) {
    return numbers.has(value) || numbers.has(ReplyCheck.cents(value));
  }

  /**
   * Give 100 times an amount, as a site that keeps prices in cents writes it. The
   * product is rounded to 15 significant digits, the most a double keeps exactly, so
   * the error of binary fractions does not count: $0.29 is 29 cents, where 0.29 * 100
   * is 28.999999999999996.
   *
   * :param value: The amount's value.
   * :return: The number of cents.
   */
  static cents(value) {
    return Number((value * 100).toPrecision(15));
  }
}
