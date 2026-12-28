// Checks the examples site.js gives NoKey.install(), which NoKey writes into the model's
// prompt. Each example's answer calls one of the site's tools, so no example holds a
// prepared reply to a visitor's question, and no example holds the text of a question in
// eval/questions/com-tam.json.
//
// Run: npm test, or node --test com-tam_agentified/tests/examples.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { overlaps } from "../../eval/src/contamination.mjs";
// site.js boots the runtime and NoKey only in a browser. Here it gives its examples.
import { AssistantMount } from "../site.js";

const EXAMPLES = AssistantMount.NOKEY_EXAMPLES;

/**
 * Read a JSON file of this repository.
 *
 * :param relative: Its path from this folder.
 * :return: Its parsed content.
 */
async function readJson(relative) {
  return JSON.parse(await readFile(new URL(relative, import.meta.url), "utf8"));
}

/**
 * Say what keeps one example's answer from calling one of the site's tools.
 *
 * NoKey writes an example's answer as the model's JSON answer (ToolPrompt.instructions in
 * nokey/src/prompt/tool-prompt.js): "next" names the tool and "tool_calls" lists calls of
 * it. NoKey leaves out an example whose "next" is neither "reply" nor one of the
 * request's tools. An answer with "next": "reply" or a reply text is a prepared reply.
 *
 * :param answer: The example's answer.
 * :param tools: The names of the site's tools.
 * :return: The problem, or null when the answer calls one of the tools.
 */
function answerProblem(answer, tools) {
  if (answer === null || typeof answer !== "object") {
    return "it has no answer";
  }
  if (answer.next === "reply" || Object.hasOwn(answer, "reply")) {
    return "its answer is a reply";
  }
  if (!tools.has(answer.next)) {
    return `its answer's next, ${JSON.stringify(answer.next)}, is none of the site's tools`;
  }
  const calls = Array.isArray(answer.tool_calls) ? answer.tool_calls : [];
  if (calls.length === 0 || calls.some((call) => call?.name !== answer.next)) {
    return `its answer's tool_calls do not list calls of ${answer.next}`;
  }
  return null;
}

test("each example site.js gives NoKey answers with a call of one of the site's tools", async () => {
  // The examples read here are the ones the page gives NoKey.install().
  const source = await readFile(new URL("../site.js", import.meta.url), "utf8");
  const given = (source.match(/^\s*examples:.*$/gm) || []).map((line) => line.trim());
  assert.deepEqual(given, ["examples: AssistantMount.NOKEY_EXAMPLES,"]);
  assert.ok(Array.isArray(EXAMPLES) && EXAMPLES.length > 0, "site.js gives NoKey no examples");
  // The tools the runtime sends with a visitor's first message. nokey-prime.test.mjs
  // checks this file against the runtime.
  const prime = await readJson("../nokey-prime.json");
  const tools = new Set(prime.tools.map((tool) => tool.function.name));
  const problems = [];
  for (const [index, example] of EXAMPLES.entries()) {
    const problem = answerProblem(example.answer, tools);
    if (problem !== null) {
      problems.push(`examples[${index}] (${JSON.stringify(example.visitor)}): ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

test("no example site.js gives NoKey holds a question the Evaluation_Harness asks", async () => {
  // The harness reads a question file as an array, or as an object with a questions field.
  const file = await readJson("../../eval/questions/com-tam.json");
  const questions = Array.isArray(file) ? file : file.questions;
  assert.ok(Array.isArray(questions) && questions.length > 0, "eval/questions/com-tam.json holds no questions");
  const found = overlaps(EXAMPLES, questions).map((overlap) =>
    `examples[${overlap.index}] (${JSON.stringify(overlap.example.visitor)}) holds ${overlap.questionId}: ${JSON.stringify(overlap.text)}`);
  assert.deepEqual(found, []);
});
