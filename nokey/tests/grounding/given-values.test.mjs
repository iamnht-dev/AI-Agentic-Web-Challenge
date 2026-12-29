// Tests for GivenValues: which values of a site tool call count as code-like, and which
// of those nobody gave the conversation.
import assert from "node:assert/strict";
import test from "node:test";
import { GivenValues } from "../../src/grounding/given-values.js";

const LOOK_UP = {
  name: "website_look_up_booking",
  description: "Find a booking by its confirmation code, such as TW-XXXX or TW-3MVK.",
  parameters: {type: "object", properties: {
    code: {type: "string", description: "Confirmation code the visitor gave, such as TW-3MVK."},
    lastName: {type: "string"},
    extras: {type: "array", items: {type: "string", enum: ["breakfast", "late-checkout"]}},
  }},
};

const flagged = (args, texts) => GivenValues.invented([{name: LOOK_UP.name, arguments: args}], [LOOK_UP], GivenValues.keys(texts))
  .map((item) => `${item.argument}=${item.value}`);

test("a code-like value is a short token: no white space, or a letter with a digit or a separator", () => {
  for (const value of ["TW-1234", "reserved", "Cancellation", "garden", "TW 4821", "例", "a.b@example.com"]) {
    assert.equal(GivenValues.codeLike(value), true, value);
  }
  for (const value of ["reservation for Daniel Okafor", "the visitor", "2027-10-18", "18/10/2027", "2027-10-18T19:00",
    "19:00", "7:30 pm", "12", "45.000 ₫", "$12.50", "", "  ", "--", "x".repeat(41), 12, true, null]) {
    assert.equal(GivenValues.codeLike(value), false, String(value));
  }
});

test("a value the visitor, a result, the site or the schema gave is not flagged", () => {
  // The visitor's code, written with other separators and capitals.
  assert.deepEqual(flagged({code: "tw-4821", lastName: "Okafor"}, ["My code is TW 4821, last name Okafor."]), []);
  // An id from a tool result, and the schema's enum values.
  assert.deepEqual(flagged({code: "TW-9QX2", extras: ["breakfast", "late-checkout"]}, ["{\"bookings\":[{\"code\":\"TW-9QX2\"}]}"]), []);
  // A name in a script written without spaces, inside a longer word run.
  assert.deepEqual(flagged({lastName: "田中"}, ["予約の名前は田中です"]), []);
  // Free text and dates are not code-like, so nothing needs to give them.
  assert.deepEqual(flagged({code: "reservation for Daniel Okafor", lastName: "2027-10-18"}, ["Cancel my booking"]), []);
});

test("a code-like value nobody gave is flagged, with its path, even when a description shows its shape", () => {
  const given = ["予約を確認したいです", "{\"ok\":true,\"rooms\":[{\"id\":\"garden\"}]}"];
  assert.deepEqual(flagged({code: "TW-1234", lastName: "例"}, given), ["code=TW-1234", "lastName=例"]);
  // A code copied from the tool's description is made up too.
  assert.deepEqual(flagged({code: "TW-3MVK", lastName: "garden"}, given), ["code=TW-3MVK"]);
  // A word inside another word does not give it: "reserved" is not in "preserved".
  assert.deepEqual(flagged({code: "reserved"}, ["Widgets are preserved."]), ["code=reserved"]);
  assert.deepEqual(flagged({extras: ["spa"]}, given), ["extras[0]=spa"]);
  const note = GivenValues.note([{tool: LOOK_UP.name, argument: "code", value: "TW-1234"}]);
  assert.equal(note, `${GivenValues.NOTE}\n- website_look_up_booking code: "TW-1234"`);
});
