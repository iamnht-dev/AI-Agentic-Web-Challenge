// Finds Question_Set questions copied into the examples a site gives NoKey
// (Requirement 1.5).
//
// NoKey writes a site's examples into the model's prompt. An example that holds a
// question the Evaluation_Harness asks shows the model a prepared answer to it, and the
// run would then not measure what NoKey does on its own. run.mjs checks the examples with
// overlaps() before it asks any question. Any overlap marks the run invalid, and each
// overlap names its example.
//
// What is compared:
// - An example's text is every string in it, at any depth, object keys included
//   (exampleTexts).
// - A question's text is its message and each of its before messages (questionTexts).
// - Both are compared in comparable() form: case folded, composed to NFC, with each run
//   of white space as one space. Accents and punctuation still count.
//
// overlaps() reports exactly the examples in which one string, in comparable() form,
// contains a question's text in that form, leaving out the texts that are empty in that
// form (Property 1). The module is pure: it reads no file, network or page.

/**
 * The form in which overlaps() compares texts.
 *
 * - Case is folded. JavaScript has no case folding, so the text is lowercased, uppercased
 *   and lowercased again. That also folds ß to ss, ſ to s and ligatures such as ﬁ to fi,
 *   close to Unicode's full case folding.
 * - Accents typed as combining marks equal precomposed letters: the text is decomposed
 *   before its case is folded, then composed (NFC). Composing keeps each accent on its
 *   letter, so "pho" is not found inside "phở".
 * - Each run of white space, such as a line break, a tab or a no-break space, becomes one
 *   space, and white space at either end is dropped.
 *
 * :param text: Any text.
 * :return: The text in that form. It is empty when the text holds only white space.
 */
export function comparable(text) {
  const folded = text.normalize("NFD").toLowerCase().toUpperCase().toLowerCase().normalize("NFC");
  return folded.replace(/\s+/gu, " ").trim();
}

/**
 * Every text in an example: each string in it at any depth, object keys included.
 * Numbers, booleans and null hold no text.
 *
 * An example is an entry of NoKey.install()'s examples option, as the site passes it,
 * such as {visitor, note, answer, result, reply}. Every string counts, not only the
 * fields NoKey writes into the prompt today, so a copy is found wherever the site put it.
 * Each string is searched on its own: a question split across the end of one field and
 * the start of the next is not a copy.
 *
 * :param example: One example.
 * :return: Its strings.
 */
export function exampleTexts(example) {
  if (typeof example === "string") {
    return [example];
  }
  if (Array.isArray(example)) {
    return example.flatMap((item) => exampleTexts(item));
  }
  if (example !== null && typeof example === "object") {
    return Object.entries(example).flatMap(([key, value]) => [key, ...exampleTexts(value)]);
  }
  return [];
}

/**
 * The texts of a question that no example may hold: its message, then each of its before
 * messages. The harness sends the before messages first, in the same chat, so an example
 * that holds one prepares the conversation the question is asked in.
 *
 * :param question: One entry of eval/questions/<site>.json.
 * :return: The texts, as the question file writes them.
 * :raises TypeError: When the message or a before message is not text, or before is
 *   neither an array nor left out.
 */
export function questionTexts(question) {
  const before = question.before ?? [];
  if (typeof question.message !== "string" || !Array.isArray(before) || !before.every((text) => typeof text === "string")) {
    throw new TypeError(`Question ${question.id}: its message and before messages must be text.`);
  }
  return [question.message, ...before];
}

/**
 * Find the examples that hold a question's text.
 *
 * An example holds a question when one of its exampleTexts() contains one of the
 * question's questionTexts(), both in comparable() form. A question text that is empty in
 * that form, such as a message of spaces only, is never looked for, since every text
 * would contain it. Texts of one question that are the same in that form are looked for
 * once, by the first of them.
 *
 * :param examples: The examples a site gives NoKey, as NoKey.install() takes them: an
 *   array, or undefined or null when the site gives none.
 * :param questions: The site's questions, as eval/questions/<site>.json holds them.
 * :return: One overlap for each example and each question text it holds, as
 *   {index, example, questionId, text}. index is the example's place in examples, from 0,
 *   example is the example itself, and text is the question's text as its file writes
 *   it. The overlaps follow the order of the examples, then of the questions, then of
 *   each question's texts. An empty array means that no example holds a question.
 * :raises TypeError: When examples or questions is not an array, or questionTexts()
 *   refuses a question.
 */
export function overlaps(examples, questions) {
  const given = examples ?? [];
  if (!Array.isArray(given)) {
    throw new TypeError("The examples must be an array, as NoKey.install() takes them.");
  }
  if (!Array.isArray(questions)) {
    throw new TypeError("The questions must be an array.");
  }
  const sought = [];
  for (const question of questions) {
    const forms = new Set();
    for (const text of questionTexts(question)) {
      const form = comparable(text);
      if (form !== "" && !forms.has(form)) {
        forms.add(form);
        sought.push({questionId: question.id, text, form});
      }
    }
  }
  const found = [];
  for (const [index, example] of given.entries()) {
    const held = exampleTexts(example).map(comparable);
    for (const {questionId, text, form} of sought) {
      if (held.some((part) => part.includes(form))) {
        found.push({index, example, questionId, text});
      }
    }
  }
  return found;
}
