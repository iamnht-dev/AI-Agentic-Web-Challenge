// Checks the Question_Sets in eval/questions/ (Requirement 7): one file for each site of
// eval/sites.json (7.1), every question with the fields the README documents, so that each
// gives its required facts, forbidden facts and language (7.5), a file run.mjs loads and
// chooses each set from, follow-ups right after a question of their own set, and no fact
// both required and forbidden. Per site: at least 10 questions (7.2), the four languages
// (7.3), every kind (7.4), dev and held-out halves within one question (7.6), and a
// Vietnamese question without diacritics that uses "ko" (7.7). Failures name the file and
// the question. It reads only eval/sites.json and eval/questions/, so it needs no
// agentic-web/.
// Run: npm test, or node --test eval/tests/questions.test.mjs
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { readSites } from "../src/prepare.mjs";
import { chooseQuestions, loadQuestions, RUN_PATHS, SET_CHOICES } from "../src/run.mjs";
import { Score } from "../src/score.mjs";

/** The sets (Requirement 7.6), languages (7.3) and kinds (7.4) every site must have. */
const SETS = ["dev", "held-out"];
const LANGUAGES = ["vi", "en", "fr", "ja"];
const KINDS = ["filter", "rank", "rule", "act", "follow-up", "out-of-scope"];

/** The fewest questions a site may have (Requirement 7.2). */
const MIN_QUESTIONS = 10;

/** The fields of a question file, of a question, and of a question's state. */
const FILE_KEYS = ["site", "note", "questions"];
const QUESTION_KEYS = ["id", "set", "language", "kind", "before", "message", "mustInclude", "mustNotInclude", "state"];
const STATE_KEYS = ["mustInclude", "mustNotInclude"];

/** A question's id: a prefix that every id of the file shares, a hyphen and a number. */
const ID = /^([a-z][a-z0-9]*)-\d+$/;

/** The informal "ko", for "không", as a whole word. */
const KO = /(?<![\p{L}\p{N}])ko(?![\p{L}\p{N}])/iu;

/** The sites, and each site's question file as it was read: {site, shown, file, error}. */
const {sites: SITES} = await readSites(RUN_PATHS.sites);
const FILES = await Promise.all(SITES.map(readQuestionFile));

/**
 * Read a site's question file.
 *
 * :param site: A site of sites.json.
 * :return: {site, shown, file, error}: the file's path from the repository's root, and its
 *   JSON, or the reason it cannot be read.
 */
async function readQuestionFile(site) {
  const shown = `eval/questions/${site.id}.json`;
  try {
    return {site, shown, file: JSON.parse(await readFile(path.join(RUN_PATHS.questions, `${site.id}.json`), "utf8"))};
  } catch (error) {
    return {site, shown, error: `${shown} cannot be read as JSON: ${error.message}`};
  }
}

/**
 * The questions of a file that was read, failing the test when it has none to give.
 *
 * :param entry: One of FILES.
 * :return: The file's questions, in file order.
 */
function questionsIn({shown, file, error}) {
  assert.ok(error === undefined, error);
  assert.ok(Array.isArray(file?.questions), `${shown} must be an object whose questions field holds a list`);
  return file.questions;
}

/** A question as failures name it: its id, or its place in the file. */
function label(question, index) {
  return isText(question?.id) ? question.id : `the question at index ${index}`;
}

/** Fail with every problem, one per line, when there is any. */
function noProblems(problems) {
  assert.ok(problems.length === 0, `${problems.length} ${problems.length === 1 ? "problem" : "problems"}:\n${problems.join("\n")}`);
}

/** Whether a value is a JSON object: not null, not an array. */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a value is a text with something besides white space. */
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** Whether a value is a list of such texts, which may be empty. */
function isTexts(value) {
  return Array.isArray(value) && value.every(isText);
}

/** Whether a value is a non-empty list of facts, each a non-empty list of alternatives. */
function isFacts(value) {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => isTexts(entry) && entry.length > 0);
}

/**
 * What is wrong with one question's fields.
 *
 * :param question: A question of a file.
 * :return: A text for each wrong field; none when the question is right.
 */
function fieldProblems(question) {
  if (!isObject(question)) {
    return ["must be an object"];
  }
  const unknown = Object.keys(question).filter((key) => !QUESTION_KEYS.includes(key));
  const {state} = question;
  const stateIsRight = isObject(state) && Object.keys(state).every((key) => STATE_KEYS.includes(key))
    && isFacts(state.mustInclude) && isTexts(state.mustNotInclude);
  return [
    unknown.length > 0 && `has unknown fields ${unknown.join(", ")}`,
    !isText(question.id) && "id must be a non-empty text",
    !SETS.includes(question.set) && `set must be one of ${SETS.join(", ")}`,
    !LANGUAGES.includes(question.language) && `language must be one of ${LANGUAGES.join(", ")}`,
    !KINDS.includes(question.kind) && `kind must be one of ${KINDS.join(", ")}`,
    !isTexts(question.before) && "before must be a list of non-empty texts, which may be empty",
    !isText(question.message) && "message must be a non-empty text",
    !isFacts(question.mustInclude) && "mustInclude must be a non-empty list of facts, each a non-empty list of non-empty texts",
    !isTexts(question.mustNotInclude) && "mustNotInclude must be a list of non-empty texts",
    state !== null && !stateIsRight && "state must be null or {mustInclude, mustNotInclude}, shaped as the question's own",
    question.kind === "act" && state === null && "an act question must have a state",
    question.kind !== "act" && isObject(state) && "only an act question has a state; the others have null",
  ].filter(Boolean);
}

/**
 * The required facts that are forbidden too, compared as the scorer compares texts: in
 * NFC and lower case, with white space collapsed.
 *
 * :param facts: {mustInclude, mustNotInclude}: a question, or its state.
 * :return: Each such required fact, as the file writes it.
 */
function conflicts({mustInclude, mustNotInclude}) {
  const forbidden = new Set((Array.isArray(mustNotInclude) ? mustNotInclude : []).filter(isText).map(Score.normalize));
  return (Array.isArray(mustInclude) ? mustInclude.flat() : []).filter((fact) => isText(fact) && forbidden.has(Score.normalize(fact)));
}

/**
 * Whether a message is Vietnamese as visitors often type it (Requirement 7.7): no letter
 * outside ASCII, after NFC, so no diacritics and no "đ", and the word "ko".
 *
 * :param message: A question's message.
 * :return: True for "giao hang co mien phi ko?".
 */
function isInformalVietnamese(message) {
  const text = String(message).normalize("NFC");
  return (text.match(/\p{L}/gu) ?? []).every((letter) => /^[A-Za-z]$/.test(letter)) && KO.test(text);
}

test("the checks find wrong fields, facts both required and forbidden, and formal Vietnamese", () => {
  const right = {id: "ct-01", set: "dev", language: "vi", kind: "act", before: [], message: "Thêm 1 trà đá",
    mustInclude: [["Trà đá"]], mustNotInclude: [], state: {mustInclude: [["Trà đá"]], mustNotInclude: []}};
  assert.deepEqual(fieldProblems(right), []);
  assert.deepEqual(fieldProblems({...right, state: null}), ["an act question must have a state"]);
  assert.deepEqual(fieldProblems({...right, kind: "rule"}), ["only an act question has a state; the others have null"]);
  assert.equal(fieldProblems({...right, mustInclude: [[]], before: [" "], mustNotIncude: []}).length, 3);
  assert.equal(fieldProblems({...right, state: {mustInclude: [], mustNotInclude: []}}).length, 1);
  assert.deepEqual(conflicts({mustInclude: [["Trà Đá", "Iced tea"]], mustNotInclude: ["tra\u0300  đa\u0301", "Trà"]}), ["Trà Đá"]);
  assert.equal(isInformalVietnamese("giao hang co mien phi ko?"), true);
  assert.equal(isInformalVietnamese("Ko co mon chay a"), true);
  assert.equal(isInformalVietnamese("giao hàng có miễn phí ko?"), false);
  assert.equal(isInformalVietnamese("di bo duoc ko, dđ"), false);
  assert.equal(isInformalVietnamese("giao hang co mien phi khong, kong?"), false);
});

test("eval/questions/ holds one question file for each site of eval/sites.json, and no other", async () => {
  const ids = SITES.map((site) => site.id);
  const files = (await readdir(RUN_PATHS.questions)).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
  noProblems([
    ...ids.filter((id) => !files.includes(id)).map((id) => `eval/questions/${id}.json is missing: the site ${id} of eval/sites.json has no Question_Set`),
    ...files.filter((id) => !ids.includes(id)).map((id) => `eval/questions/${id}.json is named for no site of eval/sites.json`),
  ]);
});

for (const entry of FILES) {
  const {site, shown} = entry;

  test(`${shown}: the file and each of its questions have the fields the README documents`, () => {
    const questions = questionsIn(entry);
    const {file} = entry;
    const unknown = Object.keys(file).filter((key) => !FILE_KEYS.includes(key));
    const problems = [
      file.site !== site.id && `site is ${JSON.stringify(file.site)}, but must be "${site.id}", the site of eval/sites.json the file is named for`,
      unknown.length > 0 && `has unknown fields ${unknown.join(", ")}`,
      "note" in file && !isText(file.note) && "note must be a non-empty text",
    ].filter(Boolean).map((detail) => `${shown}: ${detail}`);
    const seen = new Set();
    let first = null;
    questions.forEach((question, index) => {
      const wrong = fieldProblems(question);
      if (isText(question?.id)) {
        const prefix = ID.exec(question.id)?.[1];
        if (prefix === undefined) {
          wrong.push("id must be a prefix, a hyphen and a number, such as ct-07");
        } else if (first === null) {
          first = {prefix, id: question.id};
        } else if (prefix !== first.prefix) {
          wrong.push(`the id's prefix must be "${first.prefix}", as in ${first.id}`);
        }
        if (seen.has(question.id)) {
          wrong.push("an earlier question has the same id");
        }
        seen.add(question.id);
      }
      problems.push(...wrong.map((detail) => `${shown} ${label(question, index)}: ${detail}`));
    });
    noProblems(problems);
  });

  test(`${shown}: run.mjs loads it and chooses each set from it`, async () => {
    const questions = await loadQuestions(site);
    for (const set of SET_CHOICES) {
      chooseQuestions(questions, set, shown);
    }
  });

  test(`${shown}: each follow-up comes right after a question of its own set`, () => {
    const questions = questionsIn(entry);
    const problems = [];
    questions.forEach((question, index) => {
      const previous = questions[index - 1];
      if (question?.kind !== "follow-up") {
        return;
      }
      if (previous === undefined) {
        problems.push(`${shown} ${label(question, index)}: a follow-up cannot be the file's first question`);
      } else if (previous?.set !== question.set) {
        problems.push(`${shown} ${label(question, index)}: follows ${label(previous, index - 1)}, of the ${previous?.set} set, not the ${question.set} set`);
      }
    });
    noProblems(problems);
  });

  test(`${shown}: no fact is both required and forbidden in one question`, () => {
    const problems = [];
    questionsIn(entry).forEach((question, index) => {
      for (const [facts, where] of [[question, ""], [question?.state, "state."]]) {
        for (const fact of isObject(facts) ? conflicts(facts) : []) {
          problems.push(`${shown} ${label(question, index)}: ${JSON.stringify(fact)} is in both ${where}mustInclude and ${where}mustNotInclude`);
        }
      }
    });
    noProblems(problems);
  });

  test(`${shown}: has at least ${MIN_QUESTIONS} questions`, () => {
    const {length} = questionsIn(entry);
    assert.ok(length >= MIN_QUESTIONS, `${shown} has ${length} questions, fewer than ${MIN_QUESTIONS}`);
  });

  test(`${shown}: has questions in ${LANGUAGES.join(", ")}`, () => {
    const questions = questionsIn(entry);
    const missing = LANGUAGES.filter((language) => !questions.some((question) => question?.language === language));
    assert.deepEqual(missing, [], `${shown} has no question in ${missing.join(", ")}`);
  });

  test(`${shown}: has questions of every kind`, () => {
    const questions = questionsIn(entry);
    const missing = KINDS.filter((kind) => !questions.some((question) => question?.kind === kind));
    assert.deepEqual(missing, [], `${shown} has no question of the kind ${missing.join(", ")}`);
  });

  test(`${shown}: its dev and held-out halves are within one question of each other`, () => {
    const [dev, heldOut] = SETS.map((set) => questionsIn(entry).filter((question) => question?.set === set).length);
    assert.ok(Math.abs(dev - heldOut) <= 1, `${shown} has ${dev} dev and ${heldOut} held-out questions, more than one apart`);
  });

  test(`${shown}: has a Vietnamese question without diacritics that uses "ko"`, () => {
    const vietnamese = questionsIn(entry).filter((question) => question?.language === "vi");
    const informal = vietnamese.filter((question) => isText(question.message) && isInformalVietnamese(question.message));
    assert.ok(informal.length > 0, `${shown} has no vi question whose message has only ASCII letters and the word "ko". Its vi questions: ${vietnamese.map((question) => question.id).join(", ") || "none"}`);
  });
}
