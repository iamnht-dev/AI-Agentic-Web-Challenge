// The grammars NoKey's generations run under: a fixed small set per page.
//
// WebLLM's grammar compiler keeps every grammar it compiled, keyed by the schema's text,
// in a WebAssembly memory of at most 2 GB. A grammar with a site's tools takes a few
// hundred megabytes there (about 570 to 810 MB in Chrome, task 12.2), so a page that
// compiles a few of them aborts ("Aborted()"), as the harbor tours site did once its
// basket agent, with its own tools, answered after the repeated-call guard's grammar.
// So the text of every grammar comes from here, and a page uses at most these:
//
//   answer   the agent the visitor talks to: its site tools, nokey_lookup and a reply;
//            the warmup compiles it while the page loads
//   agent    every other agent, as one the site's agents call: any tool, nokey_lookup
//            and a reply, the same text for every agent (ToolPrompt.agentSchema())
//   reply    a reply alone, when the model must reply now
//   fallback the fallback sentence (Requirement 4.7)
//
// After a failed lookup grammar, which replaces the engine first, the request goes on
// with the answer or agent grammar without nokey_lookup: one more text on a new engine.
import { Lookup } from "../grounding/lookup.js";
import { ToolPrompt } from "../prompt/tool-prompt.js";

/**
 * Gives the grammar of each generation, from a fixed small set of texts.
 */
export class Grammars {
  /**
   * The modes of a generation, as AnswerLoop keeps them.
   */
  static MODES = ["answer", "reply", "fallback"];

  /**
   * Give the grammar of one generation.
   *
   * :param mode: "answer" for the whole answer grammar, "reply" for a reply alone, or
   *   "fallback" for the fallback sentence.
   * :param tools: The request's tools, from ToolPrompt.usableTools().
   * :param chat: True when the request is for the agent the visitor talks to.
   * :param lookup: True while the grammar offers nokey_lookup.
   * :return: The JSON schema.
   */
  static of(mode, tools, chat, lookup = true) {
    if (mode === "reply") {
      return ToolPrompt.replySchema();
    }
    if (mode === "fallback") {
      return ToolPrompt.fallbackSchema();
    }
    const schema = lookup ? Lookup.grammar() : null;
    return chat ? ToolPrompt.answerSchema(tools, schema) : ToolPrompt.agentSchema(schema);
  }

  /**
   * Give every grammar text a page can use, with the tools of the agent the visitor
   * talks to: those of() gives for each mode, for that agent and for any other, with
   * the lookup and, after a failed lookup grammar, without it.
   *
   * :param tools: The tools of the agent the visitor talks to.
   * :return: {usual, afterFailure}: the Set of the texts a page uses while its lookup
   *   grammar works, and the Set of the texts a failed lookup grammar adds.
   */
  static texts(tools) {
    const usual = new Set();
    const afterFailure = new Set();
    for (const mode of Grammars.MODES) {
      for (const chat of [true, false]) {
        usual.add(JSON.stringify(Grammars.of(mode, tools, chat, true)));
      }
    }
    for (const chat of [true, false]) {
      const text = JSON.stringify(Grammars.of("answer", tools, chat, false));
      if (!usual.has(text)) {
        afterFailure.add(text);
      }
    }
    return {usual, afterFailure};
  }
}
