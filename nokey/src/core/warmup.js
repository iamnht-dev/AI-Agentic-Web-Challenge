// Reads the site's instructions while the page loads, so the visitor's first message
// does not wait for them.
//
// The instructions come from the prime file the site publishes, or else from this
// browser's copy of the system prompt and tools of a first message on an earlier visit.
// The model reads them, with the facts the site gives it to read ahead, in a fixed
// opening message that no visitor wrote, and gives a fixed answer that is not a reply.
// Every conversation then starts from that cache.
//
// The facts read ahead also go into the session's Data_Index as soon as they are read,
// so the visitor's first message finds their lists, even before the opening is primed
// or on a site with no instructions to prime.
import { Lookup } from "../grounding/lookup.js";
import { CompactText } from "../prompt/compact.js";
import { MessageConverter } from "../prompt/messages.js";
import { ToolPrompt } from "../prompt/tool-prompt.js";
import { Status } from "../ui/status.js";
import { generate } from "./generator.js";

/**
 * The opening message of every conversation, which no visitor wrote. The model reads
 * the site's long instructions while the page loads, ending with this message and the
 * one answer PRIME_SCHEMA allows; every first message then starts from that cache
 * instead of reading them again.
 */
export const PRIME_USER = "(Warm-up while the page loads: no visitor has written yet. Read the instructions, and the facts below if any, for the visitor's messages to come.)";

/**
 * The grammar of the opening's answer, which allows one answer only: {"warmup": "done"}.
 * It is neither a reply nor in the answer's shape, so the visitor's first message has no
 * earlier reply to copy. With a reply such as "Ready." there, the model copied it, or
 * echoed the visitor's question, in new chats.
 */
export const PRIME_SCHEMA = {
  type: "object",
  properties: {
    warmup: {enum: ["done"]},
  },
  required: ["warmup"],
  additionalProperties: false,
};

/**
 * Prime the engine's cache with the opening, and have the real answer grammar compiled.
 *
 * WebLLM keeps every grammar it compiles, and a grammar compiled once takes about 0.05 s
 * the next time. So the real answer grammar is compiled first, with a one-token answer to
 * the opening message alone, a few tokens to read. The opening itself is then answered
 * under PRIME_SCHEMA, which leaves the cache holding a fixed answer.
 *
 * :param engine: The WebLLM engine.
 * :param messages: The opening: the system message and the PRIME_USER message.
 * :param grammars: The answer grammars to compile, the preferred first: one that fails,
 *   as a lookup grammar can, gives way to the next.
 * :return: A promise of the opening's generate() result.
 */
export async function primeCache(engine, messages, grammars) {
  for (let at = 0; at < grammars.length; at += 1) {
    try {
      await generate(engine, [{role: "user", content: PRIME_USER}], grammars[at], undefined, 1);
      break;
    } catch (error) {
      if (at === grammars.length - 1) {
        throw error;
      }
    }
  }
  return generate(engine, messages, PRIME_SCHEMA);
}

/**
 * The key the site's instructions are kept under in this browser.
 *
 * :param model: The id of the model in use.
 * :return: The key.
 */
export function promptKey(model) {
  return `nokey-prompt:${location.pathname}:${model}`;
}

/**
 * Keep the site's instructions and tools from a first message, so the next visit can
 * read them while the page loads.
 *
 * :param request: The request's JSON body.
 * :param model: The id of the model in use.
 */
export function rememberPrompt(request, model) {
  const messages = request.messages || [];
  if (messages.length !== 2 || messages[0].role !== "system") {
    return;
  }
  try {
    localStorage.setItem(promptKey(model), JSON.stringify({system: messages[0].content, tools: request.tools || []}));
  } catch {
    // Without storage, the site's prime file is used.
  }
}

/**
 * Start reading the site's prime file, so the warmup can use it once the model is
 * loaded. The session gets the promise of it at once, and the file once it has loaded,
 * if it holds a system prompt and tools.
 *
 * :param session: The conversation's Session.
 * :param nativeFetch: The browser's own fetch().
 * :param url: The prime file's URL, from install()'s prime option.
 */
export function readPrimeFile(session, nativeFetch, url) {
  session.primeFile = nativeFetch(url).then((response) => (response.ok ? response.json() : null)).then((source) => {
    if (source && typeof source.system === "string" && Array.isArray(source.tools)) {
      session.primeSource = source;
      return source;
    }
    return null;
  }).catch(() => null);
}

/**
 * Read the facts the site gives NoKey to read ahead, and add their lists to the
 * session's index at once.
 *
 * :param session: The conversation's Session, which keeps the facts for every chat.
 * :param options: install()'s options, whose readAhead gives the facts.
 * :return: A promise of the facts, {tool, note, result}, or of null when the site gives
 *   none or they could not be read.
 */
export async function indexReadAhead(session, options) {
  try {
    const ahead = options.readAhead ? await options.readAhead() : null;
    if (ahead && ahead.tool && ahead.result) {
      session.absorbReadAhead(ahead);
      return ahead;
    }
  } catch {
    // Without facts read ahead, the model calls the tool when it needs them.
  }
  return null;
}

/**
 * Give the grammars the warmup compiles, in order: the answer grammar with
 * nokey_lookup, which the responder's answer generations use on every site, with or
 * without facts read ahead, then the one without it, for when the lookup's fails.
 *
 * :param tools: The function definitions from ToolPrompt.usableTools().
 * :return: The two schemas.
 */
export function warmupGrammars(tools) {
  return [ToolPrompt.answerSchema(tools, Lookup.grammar()), ToolPrompt.answerSchema(tools)];
}

/**
 * Write the primed opening's user message: PRIME_USER, then the facts read ahead and
 * the lists note that names their lists, as after a tool result.
 *
 * :param ahead: The facts read ahead, as {tool, note, result}, or null.
 * :param lists: The index's lists, from DataIndex.lists().
 * :return: The message's text.
 */
export function primedUser(ahead, lists) {
  if (!ahead) {
    return PRIME_USER;
  }
  const facts = `${PRIME_USER}\n\nResult of ${ahead.tool}, read ahead when the page loaded (${ahead.note}):\n${CompactText.of(JSON.stringify(ahead.result))}`;
  const note = Lookup.listsNote(lists);
  return note ? `${facts}\n\n${note}` : facts;
}

/**
 * Read the site's instructions in the background and end with the primed opening
 * exchange. The answer schema is the real one, so its grammar is ready too.
 *
 * It indexes the facts read ahead and finds the instructions first, then waits its
 * turn in the router's queue, so the model never reads them while it answers a request.
 *
 * :param session: The conversation's Session. The prime file comes from it, and it keeps
 *   the facts read ahead, the primed opening and what the cache holds.
 * :param engine: A function that gives the engine in use, or null when none is loaded.
 *   The warmup reads it before it waits its turn and again once its turn comes, since
 *   the visitor can switch models in between.
 * :param options: install()'s options. The warmup reads their readAhead first, and
 *   their examples once its turn comes.
 * :param context: What NoKey gives the warmup: router, whose queue it waits in; model, a
 *   function that gives the id of the model in use; readyText, a function that gives the
 *   status line once the model is ready; and primed, called with the seconds the reading
 *   took and the step's usage once the opening is primed.
 */
export async function warmup(session, engine, options, context) {
  // The facts read ahead go into the index before anything else, so every message
  // finds their lists, on a site with nothing to prime too.
  const ahead = await indexReadAhead(session, options);
  // The site's prime file matches the site as published, so it comes first; this
  // browser's copy from an earlier visit is for sites without one.
  let source = session.primeSource || await session.primeFile;
  if (!source) {
    try {
      const saved = JSON.parse(localStorage.getItem(promptKey(context.model())) || "null");
      if (saved && typeof saved.system === "string" && Array.isArray(saved.tools)) {
        source = saved;
      }
    } catch {
      // No copy either.
    }
  }
  if (!source || !engine()) {
    return;
  }
  context.router.schedule(async () => {
    const tools = ToolPrompt.usableTools(source.tools);
    const system = MessageConverter.convert([{role: "system", content: source.system}], tools, undefined, undefined, options.examples)[0];
    let user = PRIME_USER;
    try {
      user = primedUser(ahead, session.index.lists());
    } catch {
      // Without facts read ahead, the model calls the tool when it needs them.
    }
    const messages = [system, {role: "user", content: user}];
    const started = performance.now();
    Status.setState("warming", "Reading this restaurant's menu and rules, so answers come faster…", 100);
    document.documentElement.classList.add("nokey-busy");
    try {
      // The real answer grammar, with nokey_lookup on every site, as the responder
      // offers it, is compiled before the visitor's first message. A lookup grammar
      // that fails, as the responder's does, gives way to the grammar without it.
      const result = await primeCache(engine(), messages, warmupGrammars(tools));
      if (result.finishReason === "stop") {
        session.prime = {system: system.content, user: user, raw: result.raw};
        session.track(messages, result, "new");
        context.primed(Math.round((performance.now() - started) / 100) / 10, result.usage);
      }
    } catch {
      // Without a prime, the first message reads the instructions itself.
    } finally {
      document.documentElement.classList.remove("nokey-busy");
    }
    Status.setState("ready", context.readyText());
  });
}
