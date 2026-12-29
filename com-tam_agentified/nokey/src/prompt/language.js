// The visitor's language, with no browser dependencies so Node tests can run it.
//
// Small models drift to English when tool results are in English. NoKey's instructions
// carry a rule for the reply's language, and each visitor message and each tool result
// is followed by a reminder that names the language when the code can tell it. After
// tool results, the reminder also asks the model to report only what they say happened.

/**
 * Tells which language a message is in, and writes the rule and the reminders that
 * keep replies in it.
 */
export class Language {
  /**
   * The rule that keeps replies in the visitor's language. Small models drift to English
   * when tool results are in English, so NoKey also repeats it after each tool result.
   */
  static RULE = "LANGUAGE: write every reply in the language of the visitor's latest message, whatever language that is (Vietnamese, English, French, Japanese, Korean, Chinese, Spanish, German, Thai, Indonesian and any other), even when tool results are in another language. Each visitor message ends with a tag that names its language. Keep names, such as dish names, as the tool results write them.";

  /**
   * The rule the reminder after tool results starts with (Requirement 5.5): a small model
   * can say an order was placed when the result says it was refused, or add a fact no
   * result gave.
   */
  static RESULTS_RULE = "Report only what the results say happened.";

  /**
   * The reminder added after tool results and after each visitor message. It names the
   * language when the code can tell it, because small models follow "reply in French"
   * far better than "reply in the visitor's language" (Requirement 5.6). After tool
   * results it starts with RESULTS_RULE, so the language still comes last, right before
   * the model writes.
   *
   * After site tool results that brought lists, LISTS_RULE comes before the reply's
   * words, so the model looks records up rather than picking or ranking them itself,
   * and SAME_CALL_RULE, so it reads the data once.
   *
   * :param visitor: The visitor's latest message.
   * :param afterResult: True after tool results, where the model should usually reply.
   * :param lists: True when the results brought lists that nokey_lookup can read.
   * :return: The reminder, such as "(Language of this message: French.)" or "(Report
   *   only what the results say happened. If these results answer the visitor, reply
   *   now, in French.)". When the code cannot tell the language, it names none.
   */
  static reminder(visitor, afterResult, lists = false) {
    const language = Language.detect(visitor);
    const target = language
      ? `in ${language}`
      : `in the same language as the visitor's message: "${Language.plainText(visitor).slice(0, 60)}"`;
    const listed = lists ? ` ${Language.SAME_CALL_RULE} ${Language.LISTS_RULE}` : "";
    return afterResult
      ? `(${Language.RESULTS_RULE}${listed} If these results answer the visitor, reply now, ${target}.)`
      : `(Language of this message: ${language || "the same as the message above"}.)`;
  }

  /**
   * The rules after site tool results that brought lists.
   */
  static SAME_CALL_RULE = "They stay above: do not call that tool again for this message.";
  static LISTS_RULE = "To pick, filter or rank the records of a list, call nokey_lookup on it first, and never compare or rank records yourself.";

  /**
   * Scripts that name their language, checked in order.
   */
  static SCRIPTS = [
    // Kana and Hangul are only Japanese and Korean, so one letter is enough; Japanese
    // also uses Chinese characters, so it is checked first.
    [/[\u3040-\u30ff]/g, "Japanese", 1],
    [/[\uac00-\ud7af\u1100-\u11ff]/g, "Korean", 1],
    [/[\u4e00-\u9fff]/g, "Chinese", 2],
    [/[\u0e00-\u0e7f]/g, "Thai", 2],
    [/[\u0600-\u06ff]/g, "Arabic", 2],
    [/[\u0590-\u05ff]/g, "Hebrew", 2],
    [/[\u0900-\u097f]/g, "Hindi", 2],
    [/[\u0400-\u04ff]/g, "Russian", 2],
    [/[\u0370-\u03ff]/g, "Greek", 2],
  ];

  /**
   * Common words of languages written in Latin letters.
   *
   * Vietnamese visitors often type without diacritics and with informal words, as in
   * "co ... ko", so Vietnamese also has common words written that way. They leave out
   * words that other languages here use, such as an, la, va, di, de, the, may, ma, con
   * and roi, and words of dish names, such as com, tam, bi and chay.
   */
  static WORDS = {
    Vietnamese: "không có cho tôi mình bạn món nào gì được và với là của nhé ạ đi muốn bao nhiêu mấy giờ đâu thế nhỉ ơi em anh chị cái này kia những các rồi chưa sao"
      + " khong ko hok co gi duoc dc voi cua nhe nha muon nhieu gio dau nhi cai nay cac chua vay phai toi ban thi nua giup xem nhat hom ngay khi neu cung truoc sau tinh giao uong xin",
    English: "the a an for and me my is are what which how when where who can i you to of with please do does have want add order some any it this that not",
    French: "le la les des est sont quels quelles quel quelle je vous pour avec et une un du de plats qui que ou il y a pas voudrais combien est-ce",
    Spanish: "el los las es son qué cuál cuáles para con y una un por quiero platos hay cuánto dónde no me gustaría tienen",
    Portuguese: "o os as é são quais para com e uma um não você pratos quero tem quanto onde gostaria vocês",
    German: "der die das ist sind welche für mit und ein eine ich nicht gerichte habt gibt es wie viel möchte bitte",
    Italian: "il lo gli è sono quali per con e una piatti vorrei quanto dove avete ci sono",
    Indonesian: "yang apa untuk dan saya tidak ada ini itu makanan mau berapa di mana bisa tolong",
    Dutch: "de het een is zijn welke voor met en ik niet gerechten hoeveel waar graag",
  };

  /**
   * Letters only Vietnamese uses among the languages above.
   */
  static VIETNAMESE_LETTERS = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi;

  /**
   * Tell which language a message is in, when the code can tell it with some confidence.
   *
   * Scripts decide at once. Latin text is scored by common words; Vietnamese letters count
   * only a little, since dish names such as "cơm tấm" appear in messages in any language.
   *
   * :param text: The message.
   * :return: The language's English name, or null when unsure.
   */
  static detect(text) {
    const value = String(text ?? "");
    for (const [pattern, name, least] of Language.SCRIPTS) {
      const found = value.match(pattern);
      if (found && found.length >= least) {
        // Ukrainian uses letters Russian does not.
        if (name === "Russian" && /[іїєґ]/i.test(value)) {
          return "Ukrainian";
        }
        return name;
      }
    }
    const words = value.toLowerCase().match(/[\p{L}'-]+/gu) || [];
    if (!words.length) {
      return null;
    }
    const scores = {};
    for (const [name, list] of Object.entries(Language.WORDS)) {
      const set = Language.wordSets[name] || (Language.wordSets[name] = new Set(list.split(" ")));
      scores[name] = words.filter((word) => set.has(word)).length;
    }
    scores.Vietnamese += Math.min(1.5, (value.match(Language.VIETNAMESE_LETTERS) || []).length * 0.1);
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [best, top] = ranked[0];
    const second = ranked[1][1];
    if (top >= 1 && top >= second + 1) {
      return best;
    }
    return null;
  }

  static wordSets = {};

  /**
   * Collapse white space.
   *
   * :param text: The text.
   * :return: The text on one line.
   */
  static plainText(text) {
    return String(text ?? "").replace(/\s+/g, " ").trim();
  }
}
