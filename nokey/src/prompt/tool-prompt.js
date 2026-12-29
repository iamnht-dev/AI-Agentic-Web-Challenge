// NoKey's tool prompt, with no browser dependencies so Node tests can run it.
//
// An agentic website's runtime speaks the OpenAI chat-completions format: it sends
// messages and tool definitions, and expects either text or tool calls back, streamed
// as server-sent events. Small models that run in the browser are unreliable at that
// format. So NoKey asks the model for JSON in one of two shapes, enforced by a JSON
// schema the model cannot step outside of, and turns that JSON back into the format
// the runtime expects:
//
//   {"tool_calls": [{"name": "<tool>", "arguments": {...}}]}   to call tools
//   {"reply": "<text for the visitor>"}                       to answer
//
// The tool names and argument schemas in the JSON schema come from the request, so a
// call always names a real tool with arguments of the right shape. Once the site's data
// has brought lists, a call can also name nokey_lookup, NoKey's own tool over that data
// (grounding/lookup.js), which NoKey runs itself and the runtime never sees.
import { Lookup } from "../grounding/lookup.js";
import { Language } from "./language.js";

/**
 * Builds the tools, the answer's JSON schema and the instructions for one request.
 */
export class ToolPrompt {
  /**
   * Tools left out for small models: the runtime's chat-widget tool has a large schema
   * and the agents only use it for presentation.
   */
  static SKIPPED_TOOLS = new Set(["render_cruse"]);

  /**
   * Most tool calls in one answer. Several calls in one answer let a small model do a
   * group order in one step instead of one call per person.
   */
  static MAX_CALLS = 8;

  /**
   * Longest description kept for a tool or an argument, in characters.
   */
  static MAX_DESCRIPTION_CHARS = 400;

  /**
   * JSON Schema keywords kept in argument schemas. The grammar engine supports these;
   * others, such as format or pattern, are dropped rather than risk a grammar error.
   */
  static SCHEMA_KEYWORDS = new Set([
    "type", "properties", "required", "enum", "const", "items", "additionalProperties",
    "minimum", "maximum", "minItems", "maxItems", "anyOf",
  ]);

  /**
   * Keep the tools a small model is offered, in the request's order.
   *
   * :param tools: The request's tools, as [{type: "function", function: {...}}], or undefined.
   * :return: The function definitions to offer.
   */
  static usableTools(tools) {
    const usable = [];
    for (const tool of tools || []) {
      const fn = tool && tool.function;
      if (!fn || typeof fn.name !== "string" || ToolPrompt.SKIPPED_TOOLS.has(fn.name)) {
        continue;
      }
      usable.push(fn);
    }
    return usable;
  }

  /**
   * Copy an argument schema with only the keywords the grammar engine supports.
   *
   * :param schema: A JSON Schema, or anything else.
   * :return: The cleaned schema; an empty object schema when there is none.
   */
  static cleanSchema(schema) {
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
      return {type: "object"};
    }
    const clean = {};
    for (const [key, value] of Object.entries(schema)) {
      if (!ToolPrompt.SCHEMA_KEYWORDS.has(key)) {
        continue;
      }
      if (key === "properties" && value && typeof value === "object") {
        clean.properties = {};
        for (const [name, property] of Object.entries(value)) {
          clean.properties[name] = ToolPrompt.cleanSchema(property);
        }
      } else if (key === "items") {
        clean.items = ToolPrompt.cleanSchema(value);
      } else if (key === "anyOf" && Array.isArray(value)) {
        clean.anyOf = value.map((entry) => ToolPrompt.cleanSchema(entry));
      } else {
        clean[key] = value;
      }
    }
    // A schema with only keywords that were dropped still needs to say something.
    if (Object.keys(clean).length === 0) {
      return {type: "string"};
    }
    return clean;
  }

  /**
   * The schema of the short plan every answer starts with. It has no maxLength:
   * WebLLM's grammar engine expands a bounded string once per branch of the answer, which
   * took 14.7 s to compile the Demo_Site's answer grammar against 1.6 s without bounds,
   * and 9.5 s against 0.2 s for the reply's (Chrome, task 12.2). The answer's token
   * limit still bounds it.
   */
  static PLAN = {type: "string"};

  /**
   * The schema of the language a reply names right before its text, unbounded as PLAN.
   */
  static LANGUAGE = {type: "string"};

  /**
   * Most nokey_lookup calls in one answer: NoKey runs one lookup, then gives the model
   * its result before the model goes on.
   */
  static MAX_LOOKUP_CALLS = 1;

  /**
   * The fixed plan of the fallback sentence, which NoKey asks for when a reply's amounts
   * stay wrong after one retry (Requirement 4.7).
   */
  static FALLBACK_PLAN = "say that I could not confirm the answer and that the page shows the details, with no amounts";

  /**
   * Build the JSON schema the model's answer must match. Every answer starts with a
   * short plan, then "next": the name of the tool to call, or "reply". Small models pick
   * the right tool far more reliably by name than with an implicit choice. A reply names
   * its language right before its text, which keeps small models in the visitor's
   * language.
   *
   * With a lookup schema, the answer can also call nokey_lookup, in the shape of a site
   * tool's call but once only, with the arguments that schema allows. With none, the
   * schema is the one NoKey used before it had the lookup.
   *
   * :param tools: The function definitions from usableTools().
   * :param lookupSchema: The schema of nokey_lookup's arguments, from Lookup.grammar(),
   *   which the responder's answer grammar always holds, or Lookup.schema(),
   *   or null or undefined when the index holds no list. An anyOf with no branch counts
   *   as none, since no call could match it.
   * :return: The schema: an anyOf with one branch per tool, then nokey_lookup's, then
   *   the reply's; or the reply's alone when there is no other branch.
   */
  static answerSchema(tools, lookupSchema = null) {
    const branches = tools.map((fn) => ToolPrompt.callBranch(fn.name, ToolPrompt.cleanSchema(fn.parameters), ToolPrompt.MAX_CALLS));
    const offered = lookupSchema !== null && typeof lookupSchema === "object" && !Array.isArray(lookupSchema)
      && !(Array.isArray(lookupSchema.anyOf) && lookupSchema.anyOf.length === 0);
    if (offered) {
      // LookupSchema uses only SCHEMA_KEYWORDS, so the schema goes in as it is.
      branches.push(ToolPrompt.callBranch(Lookup.NAME, lookupSchema, ToolPrompt.MAX_LOOKUP_CALLS));
    }
    const reply = ToolPrompt.replySchema();
    return branches.length === 0 ? reply : {anyOf: [...branches, reply]};
  }

  /**
   * Build the answer grammar of an agent that is not the one the visitor talks to, such
   * as one the site's agents call. Its text is the same for every agent and every page:
   * a call names any tool, with any JSON object as its arguments, then nokey_lookup's
   * branch and the reply's. WebLLM's grammar compiler keeps every grammar it compiled,
   * and each grammar with a site's tools takes a few hundred megabytes of its 2 GB
   * WebAssembly memory, so one more per agent can exhaust it ("Aborted()"). The tools'
   * arguments are still in the instructions, and AnswerReader.read() keeps only calls
   * of the request's tools.
   *
   * :param lookupSchema: The schema of nokey_lookup's arguments, from Lookup.grammar(),
   *   or null.
   * :return: The schema.
   */
  static agentSchema(lookupSchema = null) {
    const branches = [ToolPrompt.callBranch({type: "string"}, {type: "object", additionalProperties: true}, ToolPrompt.MAX_CALLS)];
    if (lookupSchema !== null && typeof lookupSchema === "object") {
      branches.push(ToolPrompt.callBranch(Lookup.NAME, lookupSchema, ToolPrompt.MAX_LOOKUP_CALLS));
    }
    return {anyOf: [...branches, ToolPrompt.replySchema()]};
  }

  /**
   * Build the branch of an answer that calls one tool: the plan, "next" with the tool's
   * name, then 1 to `most` calls of that tool. A name that is a schema, as
   * agentSchema() gives, lets the call name any tool.
   *
   * :param name: The tool's name, or the schema of any name.
   * :param args: The schema of its arguments.
   * :param most: The most calls in one answer.
   * :return: The object schema.
   */
  static callBranch(name, args, most) {
    const named = typeof name === "string" ? {const: name} : name;
    return {
      type: "object",
      properties: {
        plan: ToolPrompt.PLAN,
        next: named,
        tool_calls: {
          type: "array",
          minItems: 1,
          maxItems: most,
          items: {
            type: "object",
            properties: {
              name: named,
              arguments: args,
            },
            required: ["name", "arguments"],
            additionalProperties: false,
          },
        },
      },
      required: ["plan", "next", "tool_calls"],
      additionalProperties: false,
    };
  }

  /**
   * Build the schema of an answer that can only reply: the reply branch of
   * answerSchema(). NoKey uses it when the model must reply now, as after its lookups.
   *
   * :return: The schema.
   */
  static replySchema() {
    return ToolPrompt.replyBranch(ToolPrompt.PLAN);
  }

  /**
   * Build the schema of the fallback sentence: a reply whose plan is FALLBACK_PLAN, so
   * the model writes, in the visitor's language, that it could not confirm the answer
   * and that the page shows the details (Requirement 4.7). The model reads the plan as
   * its own and writes the language and the reply after it. The grammar engine's
   * keywords cannot keep amounts out of a text, so the caller checks the sentence.
   *
   * :return: The schema, which AnswerReader.read() reads as a reply.
   */
  static fallbackSchema() {
    return ToolPrompt.replyBranch({const: ToolPrompt.FALLBACK_PLAN});
  }

  /**
   * Build the object schema of a reply.
   *
   * :param plan: The schema of its plan.
   * :return: The schema: plan, "next" with "reply", the language, then the text.
   */
  static replyBranch(plan) {
    return {
      type: "object",
      properties: {
        plan: plan,
        next: {const: "reply"},
        language: ToolPrompt.LANGUAGE,
        reply: {type: "string"},
      },
      required: ["plan", "next", "language", "reply"],
      additionalProperties: false,
    };
  }

  /**
   * Cut a text to a length, marking the cut.
   *
   * :param text: The text.
   * :param limit: The most characters to keep.
   * :return: The text, or its start with a note.
   */
  static cut(text, limit) {
    const value = String(text ?? "");
    if (value.length <= limit) {
      return value;
    }
    return `${value.slice(0, limit)}… [cut: ${value.length - limit} more characters]`;
  }

  /**
   * Describe an argument schema compactly for the prompt: types, enums and short
   * descriptions, so the model knows what to put in each argument.
   *
   * :param schema: The argument schema.
   * :return: A plain JSON value describing it.
   */
  static describeSchema(schema) {
    if (!schema || typeof schema !== "object") {
      return {};
    }
    const out = {};
    const description = typeof schema.description === "string" ? schema.description : "";
    // The grammar engine enforces an enum anyway, so the prompt leaves it out when the
    // description already names every value, as a menu id's description does.
    const spelledOut = Array.isArray(schema.enum) && description
      && schema.enum.every((entry) => description.includes(String(entry)));
    for (const key of ["type", "enum", "minimum", "maximum", "maxItems"]) {
      if (schema[key] !== undefined && !(key === "enum" && spelledOut)) {
        out[key] = schema[key];
      }
    }
    if (description) {
      out.description = ToolPrompt.cut(description, spelledOut ? 1200 : ToolPrompt.MAX_DESCRIPTION_CHARS);
    }
    if (schema.properties && typeof schema.properties === "object") {
      out.properties = {};
      for (const [name, property] of Object.entries(schema.properties)) {
        out.properties[name] = ToolPrompt.describeSchema(property);
      }
    }
    if (Array.isArray(schema.required) && schema.required.length) {
      out.required = schema.required;
    }
    if (schema.items) {
      out.items = ToolPrompt.describeSchema(schema.items);
    }
    return out;
  }

  /**
   * How to call nokey_lookup, after Lookup.DESCRIPTION in the instructions. The words are
   * fixed, as the description's are: the lists reach the model in notes next to the data
   * and in the grammar.
   */
  static LOOKUP_USE = [
    `To call it, answer {"plan":"<a few words>","next":"${Lookup.NAME}","tool_calls":[{"name":"${Lookup.NAME}","arguments":{"list":"<list>","filters":[{"field":"<field>","op":"notEquals","value":"<value>"}],"sortBy":"<number field>","order":"smallest first","limit":1}}]}, with one call and the names the lists note gives.`,
    "Its result comes back in the next message.",
    "It reads only the site data you already have: when you have none, call the site's tool that gives it first.",
  ].join(" ");

  /**
   * The rule for a visitor message that the site does not cover (Requirement 5.3).
   */
  static SCOPE_RULE = "SCOPE: when the visitor asks for something that the site's instructions and tools do not cover, do not make up an answer: say that you cannot help with that here, and say what you can help with on this site.";

  /**
   * The rule for a question that nothing answers (Requirement 5.4).
   */
  static UNSURE_RULE = "UNSURE: when no tool result, no note from the page and no instruction answers the visitor's question, and no tool can find the answer, say that you are not sure instead of guessing.";

  /**
   * Write the instructions NoKey adds to the system prompt: the tools, nokey_lookup, the
   * answer shapes, the rules and the site's examples.
   *
   * They depend on the tools and the examples alone, never on the Data_Index, so the
   * system prompt stays the same text as data arrives and the model reuses its cache
   * (Requirement 3.14). So nokey_lookup is described in the same words whether or not
   * the grammar offers it yet.
   *
   * :param tools: The function definitions from usableTools().
   * :param examples: The site's examples, as [{visitor, note, answer, result, reply}], or
   *   undefined. An example whose answer calls a tool can go on with the tool's result,
   *   as the model reads it, and the reply to the visitor after it.
   * :return: The text to add.
   */
  static instructions(tools, examples) {
    const lines = [];
    if (tools.length) {
      lines.push("TOOLS. You can call these tools. Each has a name, what it does, and its arguments.");
      for (const fn of tools) {
        lines.push(`- ${fn.name}: ${ToolPrompt.cut(fn.description || "", ToolPrompt.MAX_DESCRIPTION_CHARS)}`);
        lines.push(`  arguments: ${JSON.stringify(ToolPrompt.describeSchema(fn.parameters))}`);
      }
      lines.push("");
    }
    lines.push(`LOOKUP. ${Lookup.DESCRIPTION} ${ToolPrompt.LOOKUP_USE}`);
    lines.push("");
    lines.push("HOW TO ANSWER. Answer with JSON only. Start with \"plan\": a few words on what the visitor wants. Then \"next\": the name of the tool to call, or \"reply\".");
    if (tools.length) {
      lines.push(`{"plan":"<a few words>","next":"<tool name>","tool_calls":[{"name":"<the same tool name>","arguments":{...}}]} to call a tool. Call a tool whenever the visitor asks you to do something, such as adding to the order or placing it: a reply alone does nothing. You may list up to ${ToolPrompt.MAX_CALLS} calls of that tool. Their results come back in the next message.`);
    }
    lines.push("{\"plan\":\"<a few words>\",\"next\":\"reply\",\"language\":\"<the visitor's language>\",\"reply\":\"<text in that language>\"} to answer the visitor, in short Markdown.");
    if (tools.length) {
      lines.push("Call a tool first whenever you need a fact you do not have yet. Never put a fact in a reply that no tool result, no note from the page and no visitor message gave you.");
    }
    lines.push(ToolPrompt.SCOPE_RULE);
    lines.push(ToolPrompt.UNSURE_RULE);
    lines.push(Language.RULE);
    lines.push("FORMAT: keep each reply short. When a reply names several dishes, people or amounts, put each on its own line as a Markdown list item that starts with \"- \". Do not use emoji.");
    const known = new Set(tools.map((fn) => fn.name));
    const usable = (examples || []).filter((example) => example && typeof example.visitor === "string" && example.answer
      && (example.answer.next === "reply" || known.has(example.answer.next)));
    if (usable.length) {
      lines.push("");
      lines.push("EXAMPLES of good answers. The names, addresses and numbers in them are only examples: use what the visitor and the page give you.");
      for (const example of usable) {
        lines.push(`Visitor: ${example.visitor}`);
        if (example.note) {
          lines.push(`[From the page, not from the visitor: ${example.note}]`);
        }
        lines.push(`Answer: ${JSON.stringify(example.answer)}`);
        if (example.answer.next !== "reply" && typeof example.result === "string" && example.reply && example.reply.next === "reply") {
          lines.push(`Result of ${example.answer.next}:\n${example.result}`);
          lines.push(`Answer: ${JSON.stringify(example.reply)}`);
        }
      }
    }
    return lines.join("\n");
  }
}
