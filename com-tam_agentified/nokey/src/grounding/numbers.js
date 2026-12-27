// Numbers and Money_Amounts in text, with no browser dependencies so Node tests can run
// it.
//
// Sites write prices as their pages show them, such as "45.000 ₫", "$12,345.50" or
// "12,50 €", and the model copies or rewrites them in its replies. The data index reads
// them as numbers so the lookup can filter and sort by them, and the reply check compares
// the amounts in a reply with the site's data.

/**
 * Reads numbers and Money_Amounts in text.
 *
 * How a number is read:
 *
 * - ".", "," or a space groups thousands when exactly three digits follow it and the
 *   digits before the first group are one to three that do not start with 0: "45.000",
 *   "45,000" and "45 000" are all 45000. Every group of a number uses the same mark.
 * - Any other "." or "," is the decimal mark: "12,50" is 12.5, "0,500" is 0.5 and
 *   "1234.567" is 1234.567. After groups, the decimal mark is the other mark, or either
 *   mark after space groups: "12.345,50", "12,345.50" and "12 345,50" are all 12345.5.
 *
 * The first rule relies on money having at most two decimals. What the rules cannot tell
 * apart:
 *
 * - A decimal with exactly three digits after a short whole part reads as thousands:
 *   "1,234" is 1234, even in French, where it can mean 1.234.
 * - Two numbers with only a space between them join when the second has exactly three
 *   digits: "2 120" is 2120, and "$5 200 ₫" holds one amount, 5200. A number grouped with
 *   spaces takes at most two decimals, so "2 120.000" is 2 and 120000.
 *
 * Not read: minus signs, since a hyphen before a number is usually a dash ("-5" holds 5);
 * exponents; scale words ("45k" holds 45); Indian grouping ("12,34,567" holds no number);
 * and apostrophe grouping ("1'234" holds 1 and 234).
 *
 * A Money_Amount is a number with a currency marker right before or after it, or one
 * space away: a sign (SIGN) before or after, a code (CODES) before or after, or a name
 * (NAMES and CJK_NAMES) after. Codes and names are read in any letter case, so a number
 * before a street such as "Đồng Khởi" reads as money too.
 */
export class Numbers {
  /**
   * The spaces that group digits or stand between a number and its currency, as a
   * regular expression's source: the space, the no-break space, the thin space, and the
   * narrow no-break space that French formatting puts between groups.
   */
  static SPACE = String.raw`[ \u00a0\u2009\u202f]`;

  /**
   * The forms of a number, as regular expression sources, in the order NUMBER tries them:
   * thousands grouped with "." and decimals after ","; grouped with "," and decimals after
   * "."; grouped with spaces and one or two decimals after "." or ","; and digits with
   * decimals after "." or ",". A group has exactly three digits, and the digits before
   * the first group are one to three that do not start with 0.
   */
  static FORMS = [
    String.raw`[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?`,
    String.raw`[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?`,
    String.raw`[1-9]\d{0,2}(?:${Numbers.SPACE}\d{3})+(?:[.,]\d{1,2})?`,
    String.raw`\d+(?:[.,]\d+)?`,
  ];

  /**
   * A number as written, as a regular expression's source with no capturing group. It
   * starts at a digit that follows no digit, and no digit and "." or ",". It ends where
   * no digit follows, and no "." or "," and a digit. So it never takes part of a longer
   * run of digits and marks: "27.12.2025" holds no number.
   */
  static NUMBER = String.raw`(?<!\d[.,]?)(?:${Numbers.FORMS.join("|")})(?![.,]?\d)`;

  /**
   * A currency sign, as a regular expression's source: any Unicode currency symbol, such
   * as $ € £ ¥ ₫ ₩ ₹ or ￥, except the cent signs ¢ and ￠, which count hundredths.
   */
  static SIGN = String.raw`(?![\u00a2\uffe0])\p{Sc}`;

  /**
   * The currency codes read before or after a number, in any letter case.
   */
  static CODES = "VND|VNĐ|USD|EUR|GBP|JPY|CNY|RMB|KRW|THB|SGD|AUD|NZD|CAD|HKD|CHF";

  /**
   * Currency names and abbreviations in Latin letters, read after a number, in any
   * letter case.
   */
  static NAMES = "đồng|đ|dongs|dong|dollars|dollar|euros|euro|yen";

  /**
   * Currency names in Chinese characters, Hangul and kana, read after a number. These
   * scripts put no space before the next word, so the names need no word edge.
   */
  static CJK_NAMES = "円|元|원|ドル|ユーロ|ドン";

  /**
   * A character that continues a Latin word, as a regular expression's source: a Latin
   * letter, a combining mark or a digit. Codes and names count only where none touches
   * their outer side, so "2 đêm", "5 dongles" and "12 USDT" hold no amount.
   */
  static WORD_CHAR = String.raw`[\p{Script=Latin}\p{M}\p{N}]`;

  /**
   * One or two Latin letters glued to a sign, as in US$, HK$ or $US.
   */
  static GLUED = String.raw`\p{Script=Latin}{1,2}`;

  /**
   * A currency marker before a number, as a regular expression's source: a sign, with
   * any letters glued before it, or a code.
   */
  static BEFORE = String.raw`(?:(?<!${Numbers.WORD_CHAR})${Numbers.GLUED})?${Numbers.SIGN}|(?<!${Numbers.WORD_CHAR})(?:${Numbers.CODES})`;

  /**
   * A currency marker after a number, as a regular expression's source: a sign, with any
   * letters glued to it, unless a digit follows it, since in "Room 12 $145.00" the sign
   * belongs to 145; a code or a name in Latin letters; or a name in another script.
   */
  static AFTER = String.raw`(?:(?<!${Numbers.WORD_CHAR})${Numbers.GLUED})?${Numbers.SIGN}(?:${Numbers.GLUED}(?!${Numbers.WORD_CHAR}))?(?!\d)|(?:${Numbers.CODES}|${Numbers.NAMES})(?!${Numbers.WORD_CHAR})|${Numbers.CJK_NAMES}`;

  /**
   * Every number in a text.
   */
  static NUMBERS = new RegExp(Numbers.NUMBER, "gu");

  /**
   * A marker (group 1) and the number after it (group 2), or a number (group 3) and the
   * marker after it, if any (group 4). A number takes the marker before it when it has
   * one, which leaves the marker after it to the next number, as in "USD 12 EUR 13".
   */
  static MONEY = new RegExp(String.raw`(${Numbers.BEFORE})${Numbers.SPACE}?(${Numbers.NUMBER})|(${Numbers.NUMBER})(?:${Numbers.SPACE}?(${Numbers.AFTER}))?`, "giu");

  /**
   * A whole text that is one number (group 1), with or without a marker on each side.
   */
  static VALUE = new RegExp(String.raw`^(?:(?:${Numbers.BEFORE})${Numbers.SPACE}?)?(${Numbers.NUMBER})(?:${Numbers.SPACE}?(?:${Numbers.AFTER}))?$`, "iu");

  /**
   * The spaces in a written number.
   */
  static SPACES = new RegExp(Numbers.SPACE, "gu");

  /**
   * The line terminators of JavaScript: \n, \r\n, \r, U+2028 and U+2029.
   */
  static LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

  /**
   * Read a value as a number: a finite number as it is, or a text that is one number,
   * with or without a currency marker before or after it, such as "45.000 ₫",
   * "$12,345.50", "12,50 €", "14500", "1 200" or "20 EUR". White space around the text
   * does not count. The result is the number that Number() gives for the plain decimal,
   * so "12.345,50 €" gives Number("12345.50").
   *
   * :param value: The value, such as a field of a record.
   * :return: The number, or null for anything else, such as "Sleeps 4", "$38 and $22",
   *   "10%", "-5", true or null.
   */
  static parse(value) {
    if (typeof value === "number") {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value !== "string") {
      return null;
    }
    const found = Numbers.VALUE.exec(Numbers.normalize(value).trim());
    return found ? Numbers.read(found[1]) : null;
  }

  /**
   * Find the Money_Amounts in a text: the numbers with a currency marker right before or
   * after them, or one space away, as BEFORE and AFTER describe. An amount never spans
   * two lines.
   *
   * The text around an amount must not continue it: a code or a name needs something
   * other than a Latin letter or a digit on its outer side, a sign after a number must
   * not touch the next digit, and a space alone between two numbers can join them, as the
   * class notes.
   *
   * :param text: The text, such as a reply.
   * :return: [{text, value, line}] in the order of the text: text is the amount with its
   *   marker, as normalize() leaves it; value is its number; line is the text of the line
   *   it sits on, exactly as given, without the line break.
   */
  static moneyAmounts(text) {
    const amounts = [];
    for (const line of String(text ?? "").split(Numbers.LINE_BREAK)) {
      for (const found of Numbers.normalize(line).matchAll(Numbers.MONEY)) {
        if (found[1] !== undefined || found[4] !== undefined) {
          amounts.push({text: found[0], value: Numbers.read(found[2] ?? found[3]), line: line});
        }
      }
    }
    return amounts;
  }

  /**
   * Find every number in a text, money or not, such as 6 and 30 in "6:30".
   *
   * :param text: The text, or any value, which is read as text.
   * :return: The numbers in the order of the text, repeats included.
   */
  static all(text) {
    return [...Numbers.normalize(text).matchAll(Numbers.NUMBERS)].map((found) => Numbers.read(found[0]));
  }

  /**
   * The value of a number that NUMBER found, by the rules the class notes.
   *
   * :param written: The number as written, such as "12.345,50" or "1 200".
   * :return: The number.
   */
  static read(written) {
    const digits = written.replace(Numbers.SPACES, "");
    const marks = digits.replace(/\d/g, "");
    let decimal = "";
    if (digits !== written) {
      // Spaces group the digits, so a mark is the decimal mark.
      decimal = marks;
    } else if (marks.includes(".") && marks.includes(",")) {
      decimal = marks[marks.length - 1];
    } else if (marks.length === 1 && !/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits)) {
      decimal = marks;
    }
    if (decimal === "") {
      return Number(digits.replace(/[.,]/g, ""));
    }
    const at = digits.lastIndexOf(decimal);
    return Number(`${digits.slice(0, at).replace(/[.,]/g, "")}.${digits.slice(at + 1)}`);
  }

  /**
   * Prepare a text for reading: compose accented letters (NFC), so "đồng" reads the same
   * however it was typed, and make full-width digits, commas and full stops ASCII, as in
   * "１，２００円".
   *
   * :param text: The text, or any value, which is read as text.
   * :return: The text.
   */
  static normalize(text) {
    return String(text ?? "").normalize("NFC").replace(/[\uff0c\uff0e\uff10-\uff19]/g, (mark) => String.fromCharCode(mark.charCodeAt(0) - 0xfee0));
  }
}
