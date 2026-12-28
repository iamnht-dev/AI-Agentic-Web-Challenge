// What the responder tests share: a scripted model in place of WebLLM, a stub of the
// page's status, a request and a menu, and ways to read the response as the Runtime
// does. A test drives the Responder through respond(), as the router does, so no test
// needs WebGPU or a browser.
import { Responder } from "../../src/core/responder.js";
import { Session } from "../../src/core/session.js";
import { DEFAULT_MODEL } from "../../src/engine/models.js";
import { Lookup } from "../../src/grounding/lookup.js";

/**
 * The system prompt of the agent the visitor talks to.
 */
export const SYSTEM = "You are the assistant of Cơm Tấm Cô Ba.";

/**
 * The request's tools: a read tool and an action, as the runtime sends them.
 */
export const TOOLS = [
  {type: "function", function: {name: "website_get_restaurant_state", description: "Gives the menu and the order.", parameters: {type: "object", properties: {}}}},
  {type: "function", function: {name: "website_add_to_cart", description: "Adds dishes to the order.", parameters: {
    type: "object",
    properties: {id: {type: "string"}, quantity: {type: "integer", minimum: 1}},
    required: ["id", "quantity"],
  }}},
];

/**
 * The facts the Demo_Site reads ahead, with fewer dishes.
 */
export const FACTS = {
  tool: "website_get_restaurant_state",
  note: "the menu",
  result: {menu: [
    {id: "suon", name: "Cơm tấm sườn", price: "45.000 ₫", category: "rice", spicy: false},
    {id: "chay", name: "Cơm tấm chay", price: "40.000 ₫", category: "rice", spicy: false},
    {id: "trung", name: "Trứng ốp la", price: "8.000 ₫", category: "side", spicy: false},
    {id: "tra-da", name: "Trà đá", price: "3.000 ₫", category: "drink", spicy: false},
  ]},
};

/**
 * Write the model's raw answers in the shapes ToolPrompt.answerSchema() allows: a reply,
 * a call of nokey_lookup, and calls of a site tool.
 */
export const reply = (text) => JSON.stringify({plan: "answer the visitor", next: "reply", language: "Vietnamese", reply: text});
export const lookup = (args) => JSON.stringify({plan: "look it up", next: Lookup.NAME, tool_calls: [{name: Lookup.NAME, arguments: args}]});
export const call = (name, args) => JSON.stringify({plan: "use a tool", next: name, tool_calls: [{name: name, arguments: args}]});

/**
 * A scripted model: each generation gets the next answer, written in pieces for onRaw
 * as WebLLM writes it, or throws it when it is an Error. A generation past the script's
 * end throws too. It keeps what each generation read and the grammar it had.
 *
 * :param answers: The raw answers, in order.
 * :return: {generate, runs}: the generate function, and [{messages, schema}].
 */
export function scripted(...answers) {
  const runs = [];
  const generate = async (engine, messages, schema, onRaw) => {
    const answer = answers[runs.length];
    runs.push({messages: messages, schema: schema});
    if (answer === undefined) {
      throw new Error(`the script has no answer ${runs.length}`);
    }
    if (answer instanceof Error) {
      throw answer;
    }
    for (let end = 8; end < answer.length; end += 8) {
      onRaw?.(answer.slice(0, end));
    }
    onRaw?.(answer);
    return {raw: answer, usage: {prompt_tokens: 120, completion_tokens: 30}, finishReason: "stop", seconds: 0.1};
  };
  return {generate: generate, runs: runs};
}

/**
 * Make a request for the agent the visitor talks to.
 *
 * :param messages: The messages after the system prompt.
 * :return: The request's JSON body.
 */
export function request(...messages) {
  return {messages: [{role: "system", content: SYSTEM}, ...messages], tools: TOOLS};
}

/**
 * Make a session whose index holds the menu read ahead.
 *
 * :return: The session.
 */
export function menuSession() {
  const session = new Session();
  session.absorbReadAhead(FACTS);
  return session;
}

/**
 * Make a responder around a session and a scripted model, with a stub status that
 * logs, a sleep that only notes its pause, and a page that is visible.
 *
 * :param session: The session.
 * :param model: A scripted() model, or any {generate}.
 * :param options: Options that replace the defaults here, such as hidden or engine.
 * :return: {responder, log, pauses, failures}: log holds {progress} and {event} entries
 *   in the order they happened; pauses, the sleeps' milliseconds; failures, the
 *   messages failed() got.
 */
export function make(session, model, options = {}) {
  const log = [];
  const pauses = [];
  const failures = [];
  const responder = new Responder({
    session: session,
    engine: () => ({interruptGenerate() {}}),
    model: () => DEFAULT_MODEL,
    notReady: () => "The model is not ready.",
    readyText: () => "ready",
    failed: (message) => failures.push(message),
    status: {
      setState: () => {},
      busy: () => {},
      progress: (detail) => log.push({progress: detail}),
    },
    generate: model.generate,
    sleep: async (ms) => {
      pauses.push(ms);
    },
    hidden: () => false,
    ...options,
  });
  return {responder: responder, log: log, pauses: pauses, failures: failures};
}

/**
 * Send a request and read its response as the Runtime does, while it is written, so
 * the log has each event where it arrived.
 *
 * :param made: What make() gave.
 * :param body: The request's JSON body.
 * :param signal: An abort signal, or undefined.
 * :return: A promise of the response's chunks, parsed, without [DONE].
 */
export async function ask(made, body, signal) {
  const {response, done} = await made.responder.respond(body, signal);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks = [];
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    for (const line of decoder.decode(read.value).split("\n\n")) {
      const data = line.replace(/^data: /, "");
      if (data !== "" && data !== "[DONE]") {
        chunks.push(JSON.parse(data));
        made.log.push({event: chunks[chunks.length - 1]});
      }
    }
  }
  await done;
  return chunks;
}

/**
 * The reply text in a response's chunks.
 *
 * :param chunks: The chunks, from ask().
 * :return: The text pieces, in order.
 */
export function pieces(chunks) {
  return chunks.map((chunk) => chunk.choices?.[0]?.delta?.content).filter((text) => typeof text === "string");
}

/**
 * The finish reason in a response's chunks.
 *
 * :param chunks: The chunks, from ask().
 * :return: The reason, such as "stop" or "tool_calls", or undefined.
 */
export function finishOf(chunks) {
  return chunks.map((chunk) => chunk.choices?.[0]?.finish_reason).find((reason) => reason);
}

/**
 * Tell whether a grammar offers nokey_lookup.
 *
 * :param schema: The grammar.
 * :return: True when one of its branches calls it.
 */
export function offersLookup(schema) {
  return JSON.stringify(schema).includes(`"next":{"const":"${Lookup.NAME}"}`);
}
