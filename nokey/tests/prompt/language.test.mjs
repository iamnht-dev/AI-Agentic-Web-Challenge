// Checks how NoKey tells a visitor message's language, and the reminders that name it.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { Language } from "../../src/prompt/language.js";

test("the language of a message is told from its script or its common words", () => {
  const cases = {
    "Món nào không cay?": "Vietnamese",
    "Add a cơm tấm sườn bì chả for Minh, please": "English",
    "Quels plats sont végétariens ?": "French",
    "営業時間は？": "Japanese",
    "有什么素食？": "Chinese",
    "채식 메뉴 있어요?": "Korean",
    "¿Qué platos son vegetarianos?": "Spanish",
    "Какие блюда вегетарианские?": "Russian",
  };
  for (const [text, language] of Object.entries(cases)) {
    assert.equal(Language.detect(text), language, text);
  }
  // A dish name alone says nothing about the visitor's language.
  assert.equal(Language.detect("sườn bì chả"), null);
  assert.equal(Language.reminder("sườn bì chả", false), "(Language of this message: the same as the message above.)");
  assert.match(Language.reminder("sườn bì chả", true), /same language as the visitor's message: "sườn bì chả"/);
});

test("the note with a visitor message names its language when NoKey can tell it", () => {
  const cases = [
    ["Có món nào không cay không?", "Vietnamese"],
    // Without diacritics, and with the informal "ko".
    ["co mon nao khong cay ko", "Vietnamese"],
    // "the" is an English word too, but the others are Vietnamese.
    ["ban co the giup toi khong", "Vietnamese"],
    ["Is there a dish that is not spicy?", "English"],
    ["Avez-vous des plats qui ne sont pas épicés ?", "French"],
    ["辛くない料理はありますか？", "Japanese"],
  ];
  for (const [text, language] of cases) {
    assert.equal(Language.reminder(text, false), `(Language of this message: ${language}.)`, text);
  }
  // A message whose language NoKey cannot tell gets a note that names no language.
  for (const text of ["sườn bì chả", "ok", "2"]) {
    assert.equal(Language.detect(text), null, text);
    assert.equal(Language.reminder(text, false), "(Language of this message: the same as the message above.)", text);
  }
});

test("the reminder after tool results asks to report only what they say happened", () => {
  assert.equal(Language.reminder("Place my order, please.", true),
    "(Report only what the results say happened. If these results answer the visitor, reply now, in English.)");
  assert.equal(Language.reminder("co mon nao khong cay ko", true),
    "(Report only what the results say happened. If these results answer the visitor, reply now, in Vietnamese.)");
  assert.equal(Language.reminder("sườn bì chả", true),
    "(Report only what the results say happened. If these results answer the visitor, reply now, in the same language as the visitor's message: \"sườn bì chả\".)");
  // The note with a visitor message has no such rule.
  assert.doesNotMatch(Language.reminder("Place my order, please.", false), /Report only/);
});
