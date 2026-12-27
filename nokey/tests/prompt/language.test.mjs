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
