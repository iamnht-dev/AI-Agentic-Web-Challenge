// Checks eval/src/contamination.mjs, which finds Question_Set questions copied into the
// examples a site gives NoKey (Requirement 1.5).
// Run: npm test, or node --test eval/tests/contamination.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { comparable, overlaps } from "../src/contamination.mjs";

/**
 * Examples shaped like the Demo_Site's: one that calls a tool, and one that replies after
 * a note from the page.
 */
const EXAMPLES = [
  {
    visitor: "One cơm tấm sườn for An, please",
    answer: {
      plan: "add the dish for An",
      next: "website_add_to_cart",
      tool_calls: [{name: "website_add_to_cart", arguments: {items: [{id: "suon", quantity: 1, person: "An"}]}}],
    },
  },
  {
    visitor: "Mỗi người trả bao nhiêu?",
    note: "the visitor's order now (version 2): An pays 45.000 ₫ for 1 × Cơm tấm sườn.",
    answer: {plan: "answer from the page note", next: "reply", language: "Vietnamese", reply: "- An: 45.000 ₫ (1 × Cơm tấm sườn)"},
  },
];

/**
 * A question as eval/questions/<site>.json holds it.
 *
 * :param id: Its id.
 * :param message: Its message.
 * :param before: The earlier messages of its chat.
 * :return: The question.
 */
function question(id, message, before = []) {
  return {id, set: "dev", language: "vi", kind: "filter", before, message, mustInclude: [], mustNotInclude: [], state: null};
}

test("each copied question is found and named, in the order of the examples", () => {
  const questions = [
    question("ct-01", "Mỗi người trả bao nhiêu?"),
    question("ct-02", "Which dishes are not spicy?"),
    question("ct-03", "One cơm tấm sườn for An, please"),
  ];
  assert.deepEqual(overlaps(EXAMPLES, questions), [
    {index: 0, example: EXAMPLES[0], questionId: "ct-03", text: "One cơm tấm sườn for An, please"},
    {index: 1, example: EXAMPLES[1], questionId: "ct-01", text: "Mỗi người trả bao nhiêu?"},
  ]);
});

test("case and white space do not hide a copy", () => {
  const examples = [{visitor: "x", answer: {plan: "p", next: "reply", language: "English", reply: "WHICH dishes\n  are NOT\tspicy?"}}];
  assert.equal(overlaps(examples, [question("ct-02", " which Dishes are not  spicy? ")]).length, 1);
  // French typography puts a no-break space before "?", and it is white space too.
  const french = [{visitor: "Quels plats sont sans sauce de poisson\u202f?"}];
  assert.equal(overlaps(french, [question("ct-04", "quels plats sont SANS sauce de poisson ?")]).length, 1);
  // Case folding goes further than lowercasing.
  assert.equal(comparable("Straße"), comparable("STRASSE"));
});

test("a question inside a longer text, at any depth of an example, is found", () => {
  const examples = [
    {visitor: "Hello"},
    {
      visitor: "Add a note to the order",
      answer: {plan: "note", next: "website_add_note", tool_calls: [{name: "website_add_note", arguments: {text: "Khách hỏi: mon nao re nhat vay? Trả lời: Trà đá."}}]},
    },
  ];
  const found = overlaps(examples, [question("ct-07", "mon nao re nhat vay")]);
  assert.deepEqual(found.map((overlap) => [overlap.index, overlap.questionId]), [[1, "ct-07"]]);
});

test("no overlap when no example holds a question's text, or the site gives no examples", () => {
  const questions = [question("ct-02", "Which dishes are not spicy?"), question("ct-05", "Món nào rẻ nhất?")];
  assert.deepEqual(overlaps(EXAMPLES, questions), []);
  assert.deepEqual(overlaps(undefined, questions), []);
  assert.deepEqual(overlaps([], questions), []);
});

test("an empty or white-space-only question text matches nothing", () => {
  const questions = [question("ct-10", ""), question("ct-11", " \n\t\u00a0\u3000"), question("ct-12", "Còn gì nữa không?", ["", "  "])];
  assert.deepEqual(overlaps(EXAMPLES, questions), []);
});

test("accents typed as combining marks match precomposed letters, and accents still count", () => {
  const precomposed = "Món nào rẻ nhất vậy?".normalize("NFC");
  const combining = precomposed.normalize("NFD");
  assert.notEqual(combining, precomposed);
  assert.equal(overlaps([{visitor: precomposed}], [question("ct-05", combining)]).length, 1);
  assert.equal(overlaps([{visitor: combining}], [question("ct-05", precomposed)]).length, 1);
  // Accents are not folded: a question written without them is another text, and a
  // decomposed accent stays on its letter.
  assert.deepEqual(overlaps([{visitor: precomposed}], [question("ct-06", "mon nao re nhat vay")]), []);
  assert.deepEqual(overlaps([{visitor: "Phở bò".normalize("NFD")}], [question("ct-08", "pho")]), []);
});

test("a before message counts, since the harness sends it first in the same chat", () => {
  const followUp = question("ct-09", "Còn món nào rẻ hơn không?", ["Mỗi người trả bao nhiêu?"]);
  assert.deepEqual(overlaps(EXAMPLES, [followUp]), [{index: 1, example: EXAMPLES[1], questionId: "ct-09", text: "Mỗi người trả bao nhiêu?"}]);
  // Texts of one question that compare the same are reported once, by the first.
  const repeated = question("ct-13", "Mỗi người trả bao nhiêu?", ["mỗi người  trả bao nhiêu?"]);
  assert.deepEqual(overlaps(EXAMPLES, [repeated]).map((overlap) => overlap.text), ["Mỗi người trả bao nhiêu?"]);
});

test("examples or questions that are not arrays, and question texts that are not text, are refused", () => {
  assert.throws(() => overlaps({visitor: "Hello"}, []), TypeError);
  assert.throws(() => overlaps([], undefined), TypeError);
  assert.throws(() => overlaps([], [{id: "ct-14", message: 7, before: []}]), {name: "TypeError", message: /^Question ct-14:/});
  assert.throws(() => overlaps([], [{id: "ct-15", message: "Hello", before: "Hi"}]), TypeError);
});
