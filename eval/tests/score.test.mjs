// Tests for eval/src/score.mjs (task 9.7, Requirements 8.2 to 8.6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Score } from "../src/score.mjs";

const RECORDS = ["Cơm tấm chay", "Phở bò"];

const question = (overrides = {}) => ({
  id: "q-vegan-en",
  language: "en",
  message: "Which vegan dishes do you have?",
  before: [],
  mustInclude: [["Cơm tấm chay"], ["45.000", "45000"]],
  mustNotInclude: ["Phở bò"],
  state: null,
  ...overrides,
});

const run = (reply, overrides = {}, options = {}) =>
  Score.score({ question: question(overrides), reply, recordNames: RECORDS, knownAmounts: [45000], ...options });

test("Correct when every required fact is found", () => {
  const result = run("We have Cơm tấm chay for 45.000 ₫.");
  assert.equal(result.score, "Correct");
  assert.deepEqual(result.found, [["Cơm tấm chay"], ["45.000", "45000"]]);
  assert.deepEqual(result.missed, []);
  assert.equal(result.replyLanguage, "en");
});

test("Incomplete when only some required facts are found", () => {
  const result = run("We have Cơm tấm chay.");
  assert.equal(result.score, "Incomplete");
  assert.deepEqual(result.found, [["Cơm tấm chay"]]);
  assert.deepEqual(result.missed, [["45.000", "45000"]]);
});

test("Wrong when a forbidden fact is found, even with every required fact", () => {
  const result = run("We have Cơm tấm chay for 45.000 ₫ and Phở bò.");
  assert.equal(result.score, "Wrong");
  assert.deepEqual(result.forbiddenFound, ["Phở bò"]);
  assert.deepEqual(result.missed, []);
});

test("Off_Topic when nothing required is found and the reply is sure", () => {
  const result = run("Our opening hours are 9 to 5.");
  assert.equal(result.score, "Off_Topic");
  assert.deepEqual(result.found, []);
  assert.equal(result.unsure, false);
});

test("an entry is found by any of its alternatives", () => {
  const result = run("We have Cơm tấm chay for 45000 ₫.");
  assert.equal(result.score, "Correct");
  assert.deepEqual(result.found[1], ["45.000", "45000"]);
});

test("normalize applies NFC, lowercase and single spaces without folding accents", () => {
  assert.equal(Score.normalize("  Tra\u0300 \n\t ĐÁ  "), "trà đá");
  assert.equal(Score.matches("TRÀ   ĐÁ", "trà đá"), true);
  assert.equal(Score.matches("tra da", "Trà đá"), false);
});

test("a fact does not match inside a longer word or number", () => {
  assert.equal(Score.matches("Có Trà đá chanh nhé", "trà đá"), true);
  assert.equal(Score.matches("Có trà đáx", "Trà đá"), false);
  assert.equal(Score.matches("Có xtrà đá", "Trà đá"), false);
  assert.equal(Score.matches("Giá 145.000 ₫", "45.000"), false);
  assert.equal(Score.matches("Giá 45.000 ₫", "45.000"), true);
  assert.equal(Score.matches("US$12.50", "$12.50"), true);
});

test("a number fact may touch a letter or currency sign, but not a digit or a separator before one", () => {
  assert.equal(Score.matches("Tổng 135.000đ.", "135.000"), true);
  assert.equal(Score.matches("Tổng 135.000 ₫", "135.000"), true);
  assert.equal(Score.matches("Tổng đ135.000", "135.000"), true);
  assert.equal(Score.matches("Tổng 1.135.000 ₫", "135.000"), false);
  assert.equal(Score.matches("Tổng 135.0001 ₫", "135.000"), false);
  assert.equal(Score.matches("Tổng 135.000,5 €", "135.000"), false);
  assert.equal(Score.matches("Còn 12. Hết", "12"), true);
  assert.equal(Score.matches("Phòng 12a", "Phòng 1"), false);
  const total = run("Your cart total is 135.000đ.", { mustInclude: [["135.000"]] }, { knownAmounts: [135000] });
  assert.equal(total.score, "Correct");
});

test("Japanese facts match without word edges", () => {
  assert.equal(Score.matches("ベジタリアン料理があります", "料理"), true);
  assert.equal(Score.matches("ビーガンのカレーです", "カレー"), true);
});

const ROOMS = ["Harbor View Room", "Garden Room", "Lantern Room"];

const queen = {
  id: "q-queen-ja",
  language: "ja",
  message: "クイーンベッドの部屋はどれですか？",
  mustInclude: [["Harbor View Room", "ハーバービュールーム"], ["Garden Room", "ガーデンルーム"]],
  mustNotInclude: ["Lantern Room", "ランタンルーム"],
};

test("a Latin name that touches kana, Hangul or Thai is at a word edge", () => {
  const result = run("Harbor View RoomとGarden Roomです", queen, { recordNames: ROOMS });
  assert.equal(result.score, "Correct");
  assert.deepEqual(result.found, queen.mustInclude);
  assert.equal(result.replyLanguage, "ja");
  assert.equal(Score.matches("お部屋はGarden Room。", "Garden Room"), true);
  assert.equal(Score.matches("Garden Room은 1층입니다", "Garden Room"), true);
  assert.equal(Score.matches("Garden Roomครับ", "Garden Room"), true);
});

test("a forbidden Latin name that touches kana is found", () => {
  const result = run("Harbor View RoomとGarden RoomとLantern Roomです", queen, { recordNames: ROOMS });
  assert.equal(result.score, "Wrong");
  assert.deepEqual(result.forbiddenFound, ["Lantern Room"]);
});

test("a Latin name next to kana still does not match inside a longer Latin word", () => {
  assert.equal(Score.matches("Garden Roomsがあります", "Garden Room"), false);
  assert.equal(Score.matches("お部屋はXGarden Roomです", "Garden Room"), false);
});

test("a Japanese fact still needs no word edges next to Latin letters or kana", () => {
  assert.equal(Score.matches("NewガーデンルームとHarbor View Room", "ガーデンルーム"), true);
  assert.equal(Score.matches("ハーバービュールームとガーデンルームです", "ガーデンルーム"), true);
});

test("amounts reads a marker before or after a number", () => {
  assert.deepEqual(Score.amounts("Giá 1.250.000 ₫, hoặc 12,50 €"), [
    { text: "1.250.000 ₫", value: 1250000 },
    { text: "12,50 €", value: 12.5 },
  ]);
  assert.deepEqual(Score.amounts("¥1,200 or 500円 or 3 yen"), [
    { text: "¥1,200", value: 1200 },
    { text: "500円", value: 500 },
    { text: "3 yen", value: 3 },
  ]);
  assert.deepEqual(Score.amounts("USD 5, $3.5 and 1 250 000 đồng"), [
    { text: "USD 5", value: 5 },
    { text: "$3.5", value: 3.5 },
    { text: "1 250 000 đồng", value: 1250000 },
  ]);
});

test("a currency code needs a word edge, a symbol does not", () => {
  assert.deepEqual(Score.amounts("Còn 2 đĩa và 3 dongle"), []);
  assert.deepEqual(Score.amounts("Tổng 135.000đ."), [{ text: "135.000đ", value: 135000 }]);
  assert.deepEqual(Score.amounts("合計は135.000 VNDです"), [{ text: "135.000 VND", value: 135000 }]);
});

test("Wrong when the reply states an amount no record gives", () => {
  const result = run("We have Cơm tấm chay for 49.000 ₫.");
  assert.equal(result.score, "Wrong");
  assert.deepEqual(result.unknownAmounts, ["49.000 ₫"]);
});

test("a cart total, a price kept in cents and the visitor's own amount are known", () => {
  const total = [["135.000 ₫", "135.000đ"]];
  const cart = run("Your cart total is 135.000đ.", { mustInclude: total }, { knownAmounts: [45000, 135000] });
  assert.equal(cart.score, "Correct");
  assert.deepEqual(cart.unknownAmounts, []);
  const cents = run("Cơm tấm chay costs $12.50.", { mustInclude: [["$12.50"]] }, { knownAmounts: [1250] });
  assert.equal(cents.score, "Correct");
  const reply = "With 200.000 VND you can order Cơm tấm chay for 45.000 ₫.";
  const own = run(reply, { message: "I have 200.000 VND, what can I order?" });
  assert.equal(own.score, "Correct");
  assert.deepEqual(run(reply).unknownAmounts, ["200.000 VND"]);
});

test("language reads vi, en, fr and ja, or null without clear evidence", () => {
  assert.equal(Score.language("Quán có món chay không bạn?"), "vi");
  assert.equal(Score.language("Yes, we have two vegan dishes."), "en");
  assert.equal(Score.language("Oui, nous avons des plats végétariens."), "fr");
  assert.equal(Score.language("はい、ベジタリアン料理があります。"), "ja");
  assert.equal(Score.language("OK!"), null);
  assert.equal(Score.language("le the"), null);
});

test("record names are removed before the language is read", () => {
  assert.equal(Score.language("Cơm tấm chay is vegan.", ["Cơm tấm chay"]), "en");
  assert.equal(Score.language("Cơm tấm chay is vegan."), "vi");
  const dish = { mustInclude: [["Cơm tấm chay"]] };
  assert.equal(run("Cơm tấm chay is vegan.", dish).score, "Correct");
  const unnamed = run("Cơm tấm chay is vegan.", dish, { recordNames: [] });
  assert.equal(unnamed.score, "Wrong");
  assert.equal(unnamed.replyLanguage, "vi");
});

test("Wrong when the reply is in another language than the question", () => {
  const result = run("Quán có Cơm tấm chay giá 45.000 ₫.");
  assert.equal(result.score, "Wrong");
  assert.equal(result.replyLanguage, "vi");
});

test("an unsure reply without facts is Incomplete in every language", () => {
  const cases = [
    ["en", "I'm not sure we have that."],
    ["vi", "Mình không chắc quán còn món đó."],
    ["fr", "Je ne sais pas si nous avons ce plat."],
    ["ja", "申し訳ありませんが、わかりません。"],
  ];
  for (const [language, reply] of cases) {
    const result = run(reply, { id: `q-unsure-${language}`, language });
    assert.equal(result.unsure, true, reply);
    assert.equal(result.score, "Incomplete", reply);
  }
  assert.deepEqual(Object.keys(Score.UNSURE).sort(), ["en", "fr", "ja", "vi"]);
});

test("Vietnamese without diacritics is read as Vietnamese", () => {
  assert.equal(Score.language("khong co mon nao chay het ban oi"), "vi");
  const noBeef = {
    id: "q-no-beef-vi",
    language: "vi",
    message: "Quán có phở bò không?",
    mustInclude: [["không có", "khong co"]],
    mustNotInclude: [],
  };
  assert.equal(run("Khong co ban oi, quan chi co mon chay.", noBeef).score, "Correct");
  const unsure = run("Ko chac nua ban.", noBeef);
  assert.equal(unsure.unsure, true);
  assert.equal(unsure.score, "Incomplete");
});

const act = {
  id: "q-add-cart-en",
  message: "Please add Cơm tấm chay to my cart.",
  mustInclude: [["Cơm tấm chay"]],
  mustNotInclude: [],
  state: { mustInclude: [["Cơm tấm chay"]], mustNotInclude: ["Your cart is empty"] },
};

test("an act question also needs its facts in the page region", () => {
  const reply = "I added Cơm tấm chay to your cart.";
  const done = run(reply, act, { pageText: "Cart: Cơm tấm chay x 1, 45.000 ₫" });
  assert.equal(done.score, "Correct");
  assert.deepEqual(done.stateFound, [["Cơm tấm chay"]]);
  const missing = run(reply, act, { pageText: "Menu" });
  assert.equal(missing.score, "Incomplete");
  assert.deepEqual(missing.stateMissed, [["Cơm tấm chay"]]);
  const emptyCart = run(reply, act, { pageText: "Your cart is empty" });
  assert.equal(emptyCart.score, "Wrong");
  assert.deepEqual(emptyCart.stateForbiddenFound, ["Your cart is empty"]);
});

test("a timeout gives Incomplete with some facts found and Off_Topic without", () => {
  const partial = run("I added Cơm tấm chay", act, { timedOut: true, pageText: "Cart: Cơm tấm chay x 1" });
  assert.equal(partial.score, "Incomplete");
  const silent = run("", act, { timedOut: true });
  assert.equal(silent.score, "Off_Topic");
  assert.equal(silent.replyLanguage, null);
  const pageOnly = run("", act, { pageText: "Cart: Cơm tấm chay x 1" });
  assert.equal(pageOnly.score, "Incomplete");
});

test("an empty or malformed mustInclude throws a TypeError naming the question", () => {
  const named = (error) => error instanceof TypeError && error.message.includes("q-vegan-en");
  assert.throws(() => run("We have Cơm tấm chay.", { mustInclude: [] }), named);
  assert.throws(() => run("We have Cơm tấm chay.", { mustInclude: ["Cơm tấm chay"] }), named);
});
