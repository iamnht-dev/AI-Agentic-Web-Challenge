// Scores one NoKey reply against one eval question (Requirements 8.2 to 8.6).
//
// Score.score() gives exactly one of Correct, Incomplete, Wrong or Off_Topic.
// Required facts are entries of alternatives, matched on normalized text with
// word edges. A reply is Wrong when it states a forbidden fact, an amount that
// no record, cart total or visitor message gives, or another language than the
// question's. Act questions also check the text of the page region.
// Pure ES module with no imports; nothing from nokey/ is used.

const LANGUAGES = ["vi", "en", "fr", "ja"];
// Scripts that put no space between words: Chinese characters, kana, Hangul,
// Thai, Lao, Khmer and Myanmar, with the marks they share, such as "ー".
const UNSPACED = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]`;
// A letter or digit that goes on with a word, and a digit that goes on with a
// number, are those of a script that puts spaces between words, such as Latin.
// So a character of an unspaced script is a word edge, as in "Garden Roomです".
const WORD_CHAR = String.raw`(?!${UNSPACED})[\p{L}\p{N}]`;
const DIGIT = String.raw`(?!${UNSPACED})\p{N}`;
const STARTS_WORD = new RegExp(`^${WORD_CHAR}`, "u");
const ENDS_WORD = new RegExp(`${WORD_CHAR}$`, "u");
const STARTS_DIGIT = new RegExp(`^${DIGIT}`, "u");
const ENDS_DIGIT = new RegExp(`${DIGIT}$`, "u");
// A number may touch a letter, as in "135.000đ", but not a digit, or a "." or
// "," that goes on with a digit, as in "1.135.000" or "135.000,5".
const BEFORE_NUMBER = new RegExp(`${DIGIT}[.,]?$`, "u");
const AFTER_NUMBER = new RegExp(`^[.,]?${DIGIT}`, "u");
const NO_EDGES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const LETTERS = /\p{L}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const WORDS = /[\p{L}\p{M}\p{N}]+/gu;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Currency markers. Symbols may touch anything; codes and words need a word
// edge on the side away from the number, as in "135.000 VNDです".
const SYMBOL = ["₫", "$", "€", "¥", "円"].map(escape).join("|");
const CODE = ["us$", "vnđ", "vnd", "đồng", "dong", "đ", "usd", "dollars", "dollar", "eur", "euros", "euro", "jpy", "yen"]
  .map((code) => code.normalize("NFC"))
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join("|");
// A number never starts inside another one. ".", "," or a space before exactly
// three digits groups thousands; any other "." or "," is the decimal mark.
const NUMBER = String.raw`(?<![\p{N}.,])\d+(?:[., ]\d{3}(?!\d))*(?:[.,]\d+)?`;
// A marker then a number (group 1), or a number then a marker (group 2), with
// at most one space between them.
const AMOUNT = new RegExp(
  String.raw`(?:${SYMBOL}|(?<!${WORD_CHAR})(?:${CODE}))\s?(${NUMBER})` +
    String.raw`|(${NUMBER})\s?(?:${SYMBOL}|(?:${CODE})(?!${WORD_CHAR}))`,
  "giu",
);

// Three-digit parts are thousands groups; any other part holds the decimals.
const parseNumber = (digits) => {
  const [head, ...parts] = digits.split(/[., ]/u);
  let whole = head;
  let decimals = "";
  for (const part of parts) {
    if (part.length === 3) whole += part;
    else decimals = part;
  }
  return Number(decimals === "" ? whole : `${whole}.${decimals}`);
};

const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

// Language evidence. Vietnamese letters are ă â đ ê ô ơ ư and every vowel with
// a tone mark (grave, acute, hook above, tilde, dot below).
const VI_LETTERS = new Set("ăâđêôơư".normalize("NFC"));
for (const vowel of "aăâeêioôơuưy".normalize("NFC")) {
  for (const tone of "\u0300\u0301\u0309\u0303\u0323") VI_LETTERS.add(`${vowel}${tone}`.normalize("NFC"));
}
const FR_LETTERS = new Set("éèàçù".normalize("NFC"));
const wordSet = (words) => new Set(words.normalize("NFC").split(" "));
const EVIDENCE_WORDS = {
  vi: wordSet("không ko khong có co món mon nào nao được duoc của cho là và bạn ban quán giá"),
  fr: wordSet("le la les des du est et vous nous pour avec sans plats nos une un pas oui ce cette"),
  en: wordSet("the and is are you we for with without of to our a an yes no dish dishes"),
};

export class Score {
  // Markers of an unsure reply, per language. Any marker of any language counts.
  static UNSURE = Object.freeze({
    vi: Object.freeze(["không chắc", "chưa chắc", "chưa rõ", "không rõ", "không biết", "khong chac", "ko chac"]),
    en: Object.freeze(["not sure", "i don't know", "i do not know", "unsure", "cannot confirm", "could not confirm"]),
    fr: Object.freeze(["pas sûr", "pas certain", "je ne sais pas", "je ne peux pas confirmer"]),
    ja: Object.freeze(["わかりません", "分かりません", "確かではありません", "確認できません"]),
  });

  // NFC, lowercase, white space runs to one space, trimmed. Accents stay.
  static normalize(text) {
    return String(text ?? "")
      .normalize("NFC")
      .toLowerCase()
      .normalize("NFC")
      .replace(/\s+/gu, " ")
      .trim();
  }

  // True when the normalized fact occurs in the normalized text with word edges.
  static matches(text, fact) {
    const needle = Score.normalize(fact);
    return needle !== "" && Score.#positions(Score.normalize(text), needle).length > 0;
  }

  // Every number with a currency marker before or after it, as [{text, value}].
  // The text keeps its case; white space runs become one space.
  static amounts(text) {
    const source = String(text ?? "").normalize("NFC").replace(/\s+/gu, " ");
    return Array.from(source.matchAll(AMOUNT), (match) => ({
      text: match[0],
      value: parseNumber(match[1] ?? match[2]),
    }));
  }

  // "vi", "en", "fr", "ja" or null, read after record names (longest first)
  // and amounts are removed, so a dish name or a price does not count.
  static language(text, recordNames = []) {
    let rest = Score.normalize(text);
    const names = [...new Set(Array.from(recordNames ?? [], (name) => Score.normalize(name)))]
      .filter((name) => name !== "")
      .sort((a, b) => b.length - a.length);
    for (const name of names) rest = Score.#remove(rest, name);
    rest = rest.replace(AMOUNT, " ");
    const letters = rest.match(LETTERS)?.length ?? 0;
    const kana = rest.match(KANA)?.length ?? 0;
    if (letters > 0 && kana * 5 >= letters) return "ja";
    const evidence = { vi: 0, fr: 0, en: 0 };
    for (const char of rest) {
      if (VI_LETTERS.has(char)) evidence.vi += 1;
      if (FR_LETTERS.has(char)) evidence.fr += 1;
    }
    for (const word of rest.match(WORDS) ?? []) {
      for (const [language, words] of Object.entries(EVIDENCE_WORDS)) {
        if (words.has(word)) evidence[language] += 1;
      }
    }
    const [first, second] = Object.entries(evidence).sort((a, b) => b[1] - a[1]);
    return first[1] > 0 && first[1] > second[1] ? first[0] : null;
  }

  // Scores one reply. pageText is the page region text, checked against
  // question.state for act questions. knownAmounts are the record prices
  // (possibly in cents) and cart totals; recordNames are left out of the
  // language reading.
  static score({ question, reply, timedOut = false, pageText = "", knownAmounts = [], recordNames = [] } = {}) {
    const q = Score.#check(question);
    const text = String(reply ?? "");
    const empty = Score.normalize(text) === "";
    const { found, missed, forbiddenFound } = Score.#facts(text, q.mustInclude, q.mustNotInclude);
    const page = q.state
      ? Score.#facts(String(pageText ?? ""), q.state.mustInclude, q.state.mustNotInclude)
      : { found: [], missed: [], forbiddenFound: [] };
    const unknownAmounts = Score.#unknownAmounts(text, q, knownAmounts);
    // A non-empty reply without a clear language counts as the question's.
    const replyLanguage = empty ? null : (Score.language(text, recordNames) ?? q.language);
    const unsure = Object.values(Score.UNSURE).some((markers) =>
      markers.some((marker) => Score.matches(text, marker)),
    );
    const someFound = found.length > 0 || page.found.length > 0;
    let score = "Off_Topic";
    if (
      forbiddenFound.length > 0 ||
      page.forbiddenFound.length > 0 ||
      unknownAmounts.length > 0 ||
      (!empty && replyLanguage !== q.language)
    ) {
      score = "Wrong";
    } else if (empty || timedOut) {
      score = someFound ? "Incomplete" : "Off_Topic";
    } else if (missed.length === 0 && page.missed.length === 0) {
      score = "Correct";
    } else if (someFound || unsure) {
      score = "Incomplete";
    }
    return {
      score,
      found,
      missed,
      forbiddenFound,
      unknownAmounts,
      replyLanguage,
      unsure,
      stateFound: page.found,
      stateMissed: page.missed,
      stateForbiddenFound: page.forbiddenFound,
    };
  }

  // Checks the question shape and fills defaults. Throws a TypeError naming
  // the question id when mustInclude is empty or malformed.
  static #check(question) {
    if (question === null || typeof question !== "object") {
      throw new TypeError("Score.score: question must be an object");
    }
    const fail = (detail) => {
      throw new TypeError(`Question ${question.id}: ${detail}`);
    };
    const isEntry = (entry) =>
      Array.isArray(entry) &&
      entry.length > 0 &&
      entry.every((fact) => typeof fact === "string" && Score.normalize(fact) !== "");
    const entries = (list, name, required) => {
      if (list == null && !required) return [];
      if (!Array.isArray(list) || (required && list.length === 0) || !list.every(isEntry)) {
        const size = required ? "a non-empty" : "an";
        fail(`${name} must be ${size} array of entries, each a non-empty array of alternative strings`);
      }
      return list;
    };
    const strings = (list, name) => {
      if (list == null) return [];
      if (!Array.isArray(list) || !list.every((item) => typeof item === "string")) {
        fail(`${name} must be an array of strings`);
      }
      return list;
    };
    const mustInclude = entries(question.mustInclude, "mustInclude", true);
    if (!LANGUAGES.includes(question.language)) fail(`language must be one of ${LANGUAGES.join(", ")}`);
    const state = question.state ?? null;
    if (state !== null && typeof state !== "object") fail("state must be null or an object");
    return {
      language: question.language,
      message: String(question.message ?? ""),
      before: strings(question.before, "before"),
      mustInclude,
      mustNotInclude: strings(question.mustNotInclude, "mustNotInclude"),
      state: state && {
        mustInclude: entries(state.mustInclude, "state.mustInclude", false),
        mustNotInclude: strings(state.mustNotInclude, "state.mustNotInclude"),
      },
    };
  }

  // Splits entries into found and missed (question order, entries as given):
  // an entry is found when any alternative matches. Lists forbidden matches.
  static #facts(text, entries, forbidden) {
    const found = [];
    const missed = [];
    for (const entry of entries) {
      (entry.some((fact) => Score.matches(text, fact)) ? found : missed).push(entry);
    }
    return { found, missed, forbiddenFound: forbidden.filter((fact) => Score.matches(text, fact)) };
  }

  // Texts of reply amounts that are not a known amount, not a known amount in
  // cents, and not an amount the visitor wrote in the message or before it.
  static #unknownAmounts(reply, question, knownAmounts) {
    const known = Array.from(knownAmounts ?? [], Number).filter(Number.isFinite);
    const visitor = [question.message, ...question.before]
      .flatMap((text) => Score.amounts(text))
      .map(({ value }) => value);
    return Score.amounts(reply)
      .filter(
        ({ value }) =>
          !known.some((amount) => same(value, amount) || same(value * 100, amount)) &&
          !visitor.some((amount) => same(value, amount)),
      )
      .map(({ text }) => text);
  }

  // Start indexes of non-overlapping matches of a normalized fact in normalized
  // text, with word edges unless the fact holds Han, Hiragana or Katakana. A
  // side of the fact that is a letter must not touch a letter or digit. A side
  // that is a digit must not touch a digit, or a "." or "," next to a digit.
  // Letters and digits here are those of WORD_CHAR, so "garden room" is in
  // "garden roomです" but not in "garden rooms".
  static #positions(text, fact) {
    const edges = !NO_EDGES.test(fact);
    const side = (digit, word, number, other) => (!edges ? null : digit.test(fact) ? number : word.test(fact) ? other : null);
    const before = side(STARTS_DIGIT, STARTS_WORD, BEFORE_NUMBER, ENDS_WORD);
    const after = side(ENDS_DIGIT, ENDS_WORD, AFTER_NUMBER, STARTS_WORD);
    const positions = [];
    let index = text.indexOf(fact);
    while (index !== -1) {
      const end = index + fact.length;
      const ok =
        !(before && before.test(text.slice(Math.max(0, index - 3), index))) &&
        !(after && after.test(text.slice(end, end + 3)));
      if (ok) positions.push(index);
      index = text.indexOf(fact, ok ? end : index + 1);
    }
    return positions;
  }

  // Replaces each edge-respecting match of a normalized fact with a space.
  static #remove(text, fact) {
    let rest = "";
    let from = 0;
    for (const index of Score.#positions(text, fact)) {
      rest += `${text.slice(from, index)} `;
      from = index + fact.length;
    }
    return rest + text.slice(from);
  }
}

export default Score;
