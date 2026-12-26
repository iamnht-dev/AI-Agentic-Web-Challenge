// NoKey's translation layer, with no browser dependencies so Node tests can run it.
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
// call always names a real tool with arguments of the right shape.

/**
 * Builds the prompt and the JSON schema for one request, and reads the model's answer.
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
   * Longest tool result kept in the prompt, in characters. Longer results are cut, with
   * a note, so one large result cannot push the conversation out of the context window.
   */
  static MAX_RESULT_CHARS = 6000;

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
   * Build the JSON schema the model's answer must match.
   *
   * :param tools: The function definitions from usableTools().
   * :return: The schema: a reply, or a list of calls to the given tools.
   */
  static PLAN = {type: "string", maxLength: 120};

  /**
   * Build the JSON schema the model's answer must match. Every answer starts with a
   * short plan, then "next": the name of the tool to call, or "reply". Small models pick
   * the right tool far more reliably by name than with an implicit choice. A reply names
   * its language right before its text, which keeps small models in the visitor's
   * language.
   *
   * :param tools: The function definitions from usableTools().
   * :return: The schema.
   */
  static answerSchema(tools) {
    const reply = {
      type: "object",
      properties: {
        plan: ToolPrompt.PLAN,
        next: {const: "reply"},
        language: {type: "string", maxLength: 30},
        reply: {type: "string"},
      },
      required: ["plan", "next", "language", "reply"],
      additionalProperties: false,
    };
    if (tools.length === 0) {
      return reply;
    }
    const branches = [];
    for (const fn of tools) {
      branches.push({
        type: "object",
        properties: {
          plan: ToolPrompt.PLAN,
          next: {const: fn.name},
          tool_calls: {
            type: "array",
            minItems: 1,
            maxItems: ToolPrompt.MAX_CALLS,
            items: {
              type: "object",
              properties: {
                name: {const: fn.name},
                arguments: ToolPrompt.cleanSchema(fn.parameters),
              },
              required: ["name", "arguments"],
              additionalProperties: false,
            },
          },
        },
        required: ["plan", "next", "tool_calls"],
        additionalProperties: false,
      });
    }
    return {
      anyOf: [...branches, reply],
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
   * Write the instructions NoKey adds to the system prompt: the tools, the answer shapes
   * and the site's examples.
   *
   * :param tools: The function definitions from usableTools().
   * :param examples: The site's examples, as [{visitor, note, answer, result, reply}], or
   *   undefined. An example whose answer calls a tool can go on with the tool's result,
   *   as the model reads it, and the reply to the visitor after it.
   * :return: The text to add.
   */
  static toolInstructions(tools, examples) {
    const lines = [];
    if (tools.length) {
      lines.push("TOOLS. You can call these tools. Each has a name, what it does, and its arguments.");
      for (const fn of tools) {
        lines.push(`- ${fn.name}: ${ToolPrompt.cut(fn.description || "", ToolPrompt.MAX_DESCRIPTION_CHARS)}`);
        lines.push(`  arguments: ${JSON.stringify(ToolPrompt.describeSchema(fn.parameters))}`);
      }
      lines.push("");
    }
    lines.push("HOW TO ANSWER. Answer with JSON only. Start with \"plan\": a few words on what the visitor wants. Then \"next\": the name of the tool to call, or \"reply\".");
    if (tools.length) {
      lines.push(`{"plan":"<a few words>","next":"<tool name>","tool_calls":[{"name":"<the same tool name>","arguments":{...}}]} to call a tool. Call a tool whenever the visitor asks you to do something, such as adding to the order or placing it: a reply alone does nothing. You may list up to ${ToolPrompt.MAX_CALLS} calls of that tool. Their results come back in the next message.`);
    }
    lines.push("{\"plan\":\"<a few words>\",\"next\":\"reply\",\"language\":\"<the visitor's language>\",\"reply\":\"<text in that language>\"} to answer the visitor, in short Markdown.");
    if (tools.length) {
      lines.push("Call a tool first whenever you need a fact you do not have yet. Never put a fact in a reply that no tool result, no note from the page and no visitor message gave you.");
    }
    lines.push(ToolPrompt.LANGUAGE_RULE);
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

  /**
   * The rule that keeps replies in the visitor's language. Small models drift to English
   * when tool results are in English, so NoKey also repeats it after each tool result.
   */
  static LANGUAGE_RULE = "LANGUAGE: write every reply in the language of the visitor's latest message, whatever language that is (Vietnamese, English, French, Japanese, Korean, Chinese, Spanish, German, Thai, Indonesian and any other), even when tool results are in another language. Each visitor message ends with a tag that names its language. Keep names, such as dish names, as the tool results write them.";

  /**
   * The reminder added after tool results and after each visitor message. It names the
   * language when the code can tell it, because small models follow "reply in French"
   * far better than "reply in the visitor's language".
   *
   * :param visitor: The visitor's latest message.
   * :param afterResult: True after tool results, where the model should usually reply.
   * :return: The reminder.
   */
  static languageReminder(visitor, afterResult) {
    const language = ToolPrompt.detectLanguage(visitor);
    const target = language
      ? `in ${language}`
      : `in the same language as the visitor's message: "${ToolPrompt.plainText(visitor).slice(0, 60)}"`;
    return afterResult
      ? `(If these results answer the visitor, reply now, ${target}.)`
      : `(Language of this message: ${language || "the same as the message above"}.)`;
  }

  /**
   * Scripts that name their language, checked in order.
   */
  static SCRIPTS = [
    // Kana and Hangul are only Japanese and Korean, so one letter is enough; Japanese
    // also uses Chinese characters, so it is checked first.
    [/[\u3040-\u30ff]/g, "Japanese", 1],
    [/[\uac00-\ud7af\u1100-\u11ff]/g, "Korean", 1],
    [/[\u4e00-\u9fff]/g, "Chinese", 2],
    [/[\u0e00-\u0e7f]/g, "Thai", 2],
    [/[\u0600-\u06ff]/g, "Arabic", 2],
    [/[\u0590-\u05ff]/g, "Hebrew", 2],
    [/[\u0900-\u097f]/g, "Hindi", 2],
    [/[\u0400-\u04ff]/g, "Russian", 2],
    [/[\u0370-\u03ff]/g, "Greek", 2],
  ];

  /**
   * Common words of languages written in Latin letters.
   */
  static WORDS = {
    Vietnamese: "không có cho tôi mình bạn món nào gì được và với là của nhé ạ đi muốn bao nhiêu mấy giờ đâu thế nhỉ ơi em anh chị cái này kia những các rồi chưa sao",
    English: "the a an for and me my is are what which how when where who can i you to of with please do does have want add order some any it this that not",
    French: "le la les des est sont quels quelles quel quelle je vous pour avec et une un du de plats qui que ou il y a pas voudrais combien est-ce",
    Spanish: "el los las es son qué cuál cuáles para con y una un por quiero platos hay cuánto dónde no me gustaría tienen",
    Portuguese: "o os as é são quais para com e uma um não você pratos quero tem quanto onde gostaria vocês",
    German: "der die das ist sind welche für mit und ein eine ich nicht gerichte habt gibt es wie viel möchte bitte",
    Italian: "il lo gli è sono quali per con e una piatti vorrei quanto dove avete ci sono",
    Indonesian: "yang apa untuk dan saya tidak ada ini itu makanan mau berapa di mana bisa tolong",
    Dutch: "de het een is zijn welke voor met en ik niet gerechten hoeveel waar graag",
  };

  /**
   * Letters only Vietnamese uses among the languages above.
   */
  static VIETNAMESE_LETTERS = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi;

  /**
   * Tell which language a message is in, when the code can tell it with some confidence.
   *
   * Scripts decide at once. Latin text is scored by common words; Vietnamese letters count
   * only a little, since dish names such as "cơm tấm" appear in messages in any language.
   *
   * :param text: The message.
   * :return: The language's English name, or null when unsure.
   */
  static detectLanguage(text) {
    const value = String(text ?? "");
    for (const [pattern, name, least] of ToolPrompt.SCRIPTS) {
      const found = value.match(pattern);
      if (found && found.length >= least) {
        // Ukrainian uses letters Russian does not.
        if (name === "Russian" && /[іїєґ]/i.test(value)) {
          return "Ukrainian";
        }
        return name;
      }
    }
    const words = value.toLowerCase().match(/[\p{L}'-]+/gu) || [];
    if (!words.length) {
      return null;
    }
    const scores = {};
    for (const [name, list] of Object.entries(ToolPrompt.WORDS)) {
      const set = ToolPrompt.wordSets[name] || (ToolPrompt.wordSets[name] = new Set(list.split(" ")));
      scores[name] = words.filter((word) => set.has(word)).length;
    }
    scores.Vietnamese += Math.min(1.5, (value.match(ToolPrompt.VIETNAMESE_LETTERS) || []).length * 0.1);
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [best, top] = ranked[0];
    const second = ranked[1][1];
    if (top >= 1 && top >= second + 1) {
      return best;
    }
    return null;
  }

  static wordSets = {};

  /**
   * Collapse white space.
   *
   * :param text: The text.
   * :return: The text on one line.
   */
  static plainText(text) {
    return String(text ?? "").replace(/\s+/g, " ").trim();
  }

  /**
   * Write a tool result compactly. JSON becomes indented "key: value" lines without
   * quotes and braces, and empty values are left out: the model reads the same facts in
   * fewer tokens, which makes every step faster. Text that is not JSON stays as it is.
   *
   * :param text: The tool result as the runtime sent it.
   * :return: The compact text.
   */
  static compactResult(text) {
    const raw = String(text ?? "");
    const trimmed = raw.trim();
    if (!/^[\[{]/.test(trimmed)) {
      return raw;
    }
    let value = null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return raw;
    }
    const lines = [];
    ToolPrompt.compactLines(value, "", lines);
    return lines.join("\n");
  }

  /**
   * Tell whether a value carries nothing.
   *
   * :param value: The value.
   * :return: True for null, undefined, "", [] and {}.
   */
  static isEmpty(value) {
    if (value === null || value === undefined || value === "") {
      return true;
    }
    if (Array.isArray(value)) {
      return value.length === 0;
    }
    return typeof value === "object" && Object.keys(value).length === 0;
  }

  /**
   * Tell whether a value fits on one line: a scalar, or a list of scalars.
   *
   * :param value: The value.
   * :return: True when it is inline.
   */
  static isInline(value) {
    if (value === null || typeof value !== "object") {
      return true;
    }
    return Array.isArray(value) && value.every((entry) => entry === null || typeof entry !== "object");
  }

  /**
   * Write a scalar or a list of scalars on one line.
   *
   * :param value: The value.
   * :return: The text.
   */
  static inline(value) {
    return Array.isArray(value) ? value.map((entry) => String(entry)).join(", ") : String(value);
  }

  /**
   * Add a value's lines.
   *
   * :param value: The value.
   * :param indent: The indent for its lines.
   * :param lines: The lines so far.
   */
  static compactLines(value, indent, lines) {
    if (ToolPrompt.isInline(value)) {
      lines.push(`${indent}${ToolPrompt.inline(value)}`);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (ToolPrompt.isInline(entry)) {
          lines.push(`${indent}- ${ToolPrompt.inline(entry)}`);
        } else if (!Array.isArray(entry) && Object.values(entry).every((field) => ToolPrompt.isInline(field))) {
          // A flat record, such as a menu item, on one line.
          const fields = [];
          for (const [key, field] of Object.entries(entry)) {
            if (!ToolPrompt.isEmpty(field)) {
              fields.push(`${key}: ${ToolPrompt.inline(field)}`);
            }
          }
          lines.push(`${indent}- ${fields.join("; ")}`);
        } else {
          lines.push(`${indent}-`);
          ToolPrompt.compactLines(entry, `${indent}  `, lines);
        }
      }
      return;
    }
    for (const [key, field] of Object.entries(value)) {
      if (ToolPrompt.isEmpty(field)) {
        continue;
      }
      if (ToolPrompt.isInline(field)) {
        lines.push(`${indent}${key}: ${ToolPrompt.inline(field)}`);
      } else {
        lines.push(`${indent}${key}:`);
        ToolPrompt.compactLines(field, `${indent}  `, lines);
      }
    }
  }

  /**
   * Read a message's text, whether it is a string or a list of content parts.
   *
   * :param content: The message content.
   * :return: The text.
   */
  static text(content) {
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (part && typeof part.text === "string") {
          parts.push(part.text);
        }
      }
      return parts.join("\n");
    }
    return content === null || content === undefined ? "" : String(content);
  }

  /**
   * Parse a tool call's arguments for the model to see again, keeping text that is not
   * JSON as it is.
   *
   * :param value: The arguments as the runtime sent them.
   * :return: The arguments as a value.
   */
  static parsedArguments(value) {
    if (typeof value !== "string") {
      return value ?? {};
    }
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  /**
   * Turn the request's messages into plain system, user and assistant messages the
   * model's chat template accepts. The model's earlier tool calls are shown in its own
   * JSON shape, and tool results come back as user messages that name the tool.
   * Consecutive messages with the same role are merged.
   *
   * An earlier answer is sent back exactly as the model wrote it when `memory` has it.
   * The engine then sees the same conversation it already holds and reuses its cache
   * instead of reading the whole prompt again, which makes each step much faster.
   *
   * :param messages: The request's messages.
   * :param tools: The function definitions from usableTools().
   * :param memory: A Map of the model's raw answers by AnswerMemory key, or undefined.
   * :param noteFor: A function (visitor message's place, text) that returns a note from
   *   the page to add to that message, or "", or undefined for none.
   * :param examples: The site's examples for the system prompt, or undefined.
   * :return: The messages to send to the model.
   */
  static messages(messages, tools, memory, noteFor, examples) {
    const names = new Map();
    const out = [];
    const push = (role, content) => {
      const last = out[out.length - 1];
      if (last && last.role === role) {
        last.content = `${last.content}\n\n${content}`;
      } else {
        out.push({role: role, content: content});
      }
    };
    const extra = ToolPrompt.toolInstructions(tools, examples);
    let system = false;
    let visitor = "";
    let visitorCount = 0;
    const list = messages || [];
    for (let index = 0; index < list.length; index += 1) {
      const message = list[index];
      const role = message && message.role;
      if (role === "system" && !system && out.length === 0) {
        push("system", `${ToolPrompt.text(message.content)}\n\n${extra}`);
        system = true;
      } else if (role === "system") {
        push("user", ToolPrompt.text(message.content));
      } else if (role === "assistant") {
        if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
          const calls = [];
          for (const call of message.tool_calls) {
            const fn = call.function || {};
            names.set(call.id, fn.name);
            calls.push({name: fn.name, arguments: ToolPrompt.parsedArguments(fn.arguments)});
          }
          const raw = memory?.get(AnswerMemory.callKey(message.tool_calls[0].id));
          push("assistant", raw ?? JSON.stringify({plan: "use a tool", next: calls[0].name, tool_calls: calls}));
        } else {
          const text = ToolPrompt.text(message.content);
          const raw = memory?.get(AnswerMemory.replyKey(text));
          push("assistant", raw ?? JSON.stringify({plan: "answer", next: "reply", language: ToolPrompt.detectLanguage(text) || "the visitor's", reply: text}));
        }
      } else if (role === "tool") {
        const name = names.get(message.tool_call_id) || message.name || "a tool";
        const result = ToolPrompt.cut(ToolPrompt.compactResult(ToolPrompt.text(message.content)), ToolPrompt.MAX_RESULT_CHARS);
        push("user", `Result of ${name}:\n${result}`);
        const next = list[index + 1];
        if (visitor && (!next || next.role !== "tool")) {
          push("user", ToolPrompt.languageReminder(visitor, true));
        }
      } else {
        visitor = ToolPrompt.text(message.content);
        visitorCount += 1;
        const note = noteFor ? noteFor(visitorCount, visitor) : "";
        const parts = [visitor];
        if (note) {
          parts.push(`[From the page, not from the visitor: ${note}]`);
        }
        parts.push(ToolPrompt.languageReminder(visitor, false));
        push("user", parts.join("\n\n"));
      }
    }
    if (!system) {
      out.unshift({role: "system", content: extra});
    }
    return out;
  }

  /**
   * Write a value as JSON with its object keys sorted, so equal values compare equal.
   *
   * :param value: The value.
   * :return: The JSON text.
   */
  static canonical(value) {
    if (Array.isArray(value)) {
      return `[${value.map((entry) => ToolPrompt.canonical(entry)).join(",")}]`;
    }
    if (value && typeof value === "object") {
      const keys = Object.keys(value).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${ToolPrompt.canonical(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  /**
   * Tell whether a conversation is the start of another, message for message.
   *
   * :param shorter: The messages that may be a prefix.
   * :param longer: The messages to compare with.
   * :return: True when every message of shorter is the same in longer, in place.
   */
  static isPrefix(shorter, longer) {
    if (shorter.length > longer.length) {
      return false;
    }
    for (let index = 0; index < shorter.length; index += 1) {
      if (shorter[index].role !== longer[index].role || shorter[index].content !== longer[index].content) {
        return false;
      }
    }
    return true;
  }

  /**
   * Tell whether a visible history leaves out only tool steps of a full transcript:
   * every visible message is in the transcript, in order, and both end the same.
   * The runtime keeps only the visitor's messages and the final replies between
   * messages, while the model's cache holds every step.
   *
   * :param visible: The history the runtime sent, without its newest message.
   * :param transcript: Every message the model has seen since its cache was reset.
   * :return: True when the transcript can stand in for the visible history.
   */
  static isCondensedFrom(visible, transcript) {
    if (!visible.length || !transcript.length) {
      return false;
    }
    const last = (list) => list[list.length - 1];
    if (last(visible).role !== last(transcript).role || last(visible).content !== last(transcript).content) {
      return false;
    }
    let at = 0;
    for (const message of visible) {
      while (at < transcript.length && (transcript[at].role !== message.role || transcript[at].content !== message.content)) {
        at += 1;
      }
      if (at === transcript.length) {
        return false;
      }
      at += 1;
    }
    return true;
  }

  /**
   * Tell whether every call in an answer repeats a call already made since the
   * visitor's last message, with the same arguments.
   *
   * :param messages: The request's messages.
   * :param calls: The answer's calls, as [{name, arguments}].
   * :return: True when the answer only repeats earlier calls.
   */
  static repeatsEarlierCall(messages, calls) {
    const made = new Set();
    for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "user") {
        break;
      }
      if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) {
          const fn = call.function || {};
          made.add(`${fn.name}:${ToolPrompt.canonical(ToolPrompt.parsedArguments(fn.arguments))}`);
        }
      }
    }
    if (made.size === 0) {
      return false;
    }
    for (const call of calls) {
      if (!made.has(`${call.name}:${ToolPrompt.canonical(call.arguments)}`)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Recover the text of a reply that was cut off before its JSON closed, as when the
   * model runs out of room. A cut-off reply still says something useful; its JSON
   * wrapper never should reach the visitor.
   *
   * :param text: The model's text.
   * :return: The reply's text, or the text as it is when it is not a cut-off reply.
   */
  static partialReply(text) {
    const start = /(^|[^\\])"reply"\s*:\s*"/.exec(text);
    if (!start || !/^\s*\{/.test(text)) {
      return text;
    }
    // Drop a half-written escape at the very end, then close the string and read it.
    const body = text.slice(start.index + start[0].length).replace(/\\u[0-9a-fA-F]{0,3}$|\\$/, "");
    try {
      return `${JSON.parse(`"${body}"`)}…`;
    } catch {
      return `${body.replace(/\\n/g, "\n").replace(/\\"/g, "\"")}…`;
    }
  }

  /**
   * Take emoji out of reply text. The prompt asks for none, but small models still add
   * some, and parts of flags such as a lone "🇻".
   *
   * :param text: Reply text, whole or a piece of it.
   * :return: The text without emoji, with no double spaces left where they were.
   */
  static withoutEmoji(text) {
    return String(text ?? "")
      .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\uFE0F\u20E3\u200D]/gu, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+\n/g, "\n");
  }

  /**
   * Read what a partly written answer says so far, to show the visitor what the model
   * is doing while it writes: its plan, then its next step.
   *
   * :param raw: The answer's text so far.
   * :return: {plan, next}: the plan as far as it is written, or ""; and the name of the
   *   tool to call, or "reply", or null until the model has written it in full.
   */
  static progressOf(raw) {
    const text = String(raw ?? "");
    // The plan is the answer's first key. Inside a reply, its quotes would be escaped.
    const plan = /\{\s*"plan"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text);
    const next = /"next"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
    const read = (body) => {
      const whole = body.replace(/\\u[0-9a-fA-F]{0,3}$|\\$/, "");
      try {
        return JSON.parse(`"${whole}"`);
      } catch {
        return whole.replace(/\\(.)/g, "$1");
      }
    };
    return {
      plan: plan ? read(plan[1]) : "",
      next: next ? read(next[1]) : null,
    };
  }

  /**
   * Read the model's answer.
   *
   * :param raw: The model's text.
   * :param tools: The function definitions from usableTools().
   * :return: {kind: "calls", calls: [{name, arguments}]} or {kind: "reply", text}.
   */
  static readAnswer(raw, tools) {
    // Qwen3 can open its answer with an empty thinking block.
    const text = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {
      return {kind: "reply", text: ToolPrompt.partialReply(text)};
    }
    const known = new Set(tools.map((fn) => fn.name));
    if (value && Array.isArray(value.tool_calls) && value.tool_calls.length) {
      const calls = [];
      for (const call of value.tool_calls.slice(0, ToolPrompt.MAX_CALLS)) {
        if (call && known.has(call.name)) {
          calls.push({name: call.name, arguments: call.arguments ?? {}});
        }
      }
      if (calls.length) {
        return {kind: "calls", calls: calls};
      }
    }
    if (value && typeof value.reply === "string") {
      return {kind: "reply", text: value.reply};
    }
    return {kind: "reply", text: text};
  }
}

/**
 * Reads a reply's text while the model is still writing its JSON, so the visitor sees
 * the first words at once instead of after the whole answer.
 */
export class ReplyStream {
  constructor() {
    // null until the answer's shape is known, then "reply", "calls", "other" or "done".
    this.mode = null;
    this.start = 0;
    this.position = 0;
  }

  /**
   * Read what the model has written so far.
   *
   * :param raw: All of the model's text so far.
   * :return: The reply text that is new since the last call; "" when there is none.
   */
  feed(raw) {
    const text = raw.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, "");
    if (/^\s*<think>/.test(text)) {
      return "";
    }
    if (this.mode === null) {
      if (/(^|[^\\])"tool_calls"\s*:/.test(text)) {
        this.mode = "calls";
      } else {
        const reply = /(^|[^\\])"reply"\s*:\s*"/.exec(text);
        if (reply) {
          this.mode = "reply";
          this.start = reply.index + reply[0].length;
          this.position = this.start;
        } else if (text.trim().length > 400) {
          this.mode = "other";
        }
      }
    }
    if (this.mode !== "reply") {
      return "";
    }
    const escapes = {n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "\"": "\"", "\\": "\\", "/": "/"};
    let out = "";
    let at = this.position;
    while (at < text.length) {
      const char = text[at];
      if (char === "\"") {
        this.mode = "done";
        break;
      }
      if (char !== "\\") {
        out += char;
        at += 1;
        continue;
      }
      // An escape: wait until it is complete.
      const next = text[at + 1];
      if (next === undefined) {
        break;
      }
      if (next === "u") {
        const hex = text.slice(at + 2, at + 6);
        if (hex.length < 4) {
          break;
        }
        out += String.fromCharCode(parseInt(hex, 16));
        at += 6;
      } else {
        out += escapes[next] ?? next;
        at += 2;
      }
    }
    this.position = at;
    return out;
  }
}

/**
 * Remembers the model's raw answers, so the next step can send them back unchanged.
 */
export class AnswerMemory {
  /**
   * Most answers kept; the oldest go first.
   */
  static LIMIT = 200;

  /**
   * The key for an answer that called tools: its first call's id.
   *
   * :param id: The tool call id.
   * :return: The key.
   */
  static callKey(id) {
    return `call:${id}`;
  }

  /**
   * The key for an answer that replied with text.
   *
   * :param text: The reply's text.
   * :return: The key.
   */
  static replyKey(text) {
    // The visitor gets the reply without emoji, and the runtime sends that text back.
    return `reply:${ToolPrompt.withoutEmoji(text).replace(/\s+/g, " ").trim()}`;
  }

  /**
   * Remember one answer.
   *
   * :param memory: The Map of raw answers.
   * :param answer: The answer from readAnswer().
   * :param completionId: The id EventStream.encode() gives the answer.
   * :param raw: The model's text, as it wrote it.
   */
  static remember(memory, answer, completionId, raw) {
    const key = answer.kind === "calls"
      ? AnswerMemory.callKey(EventStream.callId(completionId, 0))
      : AnswerMemory.replyKey(answer.text);
    memory.set(key, raw);
    while (memory.size > AnswerMemory.LIMIT) {
      memory.delete(memory.keys().next().value);
    }
  }
}

/**
 * Writes an answer as the server-sent events of an OpenAI-compatible streaming reply.
 */
export class EventStream {
  /**
   * Characters per streamed text piece.
   */
  static PIECE = 24;

  /**
   * The id of one tool call in an answer.
   *
   * :param completionId: The answer's id.
   * :param index: The call's place in the answer.
   * :return: The call's id.
   */
  static callId(completionId, index) {
    return `${completionId}_call_${index}`;
  }

  /**
   * Write one event.
   *
   * :param value: The chunk.
   * :return: The event line.
   */
  static event(value) {
    return `data: ${JSON.stringify(value)}\n\n`;
  }

  /**
   * Write an answer from readAnswer() as events.
   *
   * :param answer: {kind: "calls", calls} or {kind: "reply", text}.
   * :param model: The model name to report.
   * :param id: The completion id.
   * :param usage: Token counts to report, or null.
   * :return: The events, ending with [DONE].
   */
  /**
   * Write one chunk event.
   *
   * :param id: The completion id.
   * :param model: The model name to report.
   * :param delta: The chunk's delta.
   * :param finish: The finish reason, or null.
   * :return: The event line.
   */
  static chunk(id, model, delta, finish) {
    return EventStream.event({
      id: id,
      object: "chat.completion.chunk",
      model: model,
      choices: [
        {
          index: 0,
          delta: delta,
          finish_reason: finish,
        },
      ],
    });
  }

  /**
   * Write a piece of reply text as events.
   *
   * :param id: The completion id.
   * :param model: The model name.
   * :param text: The text.
   * :return: The events.
   */
  static text(id, model, text) {
    const events = [];
    for (let start = 0; start < text.length; start += EventStream.PIECE) {
      events.push(EventStream.chunk(id, model, {content: text.slice(start, start + EventStream.PIECE)}, null));
    }
    return events;
  }

  /**
   * Write tool calls as events.
   *
   * :param id: The completion id.
   * :param model: The model name.
   * :param calls: The calls, as [{name, arguments}].
   * :return: The events.
   */
  static calls(id, model, calls) {
    const events = [];
    for (let index = 0; index < calls.length; index += 1) {
      events.push(EventStream.chunk(id, model, {
        tool_calls: [
          {
            index: index,
            id: EventStream.callId(id, index),
            type: "function",
            function: {
              name: calls[index].name,
              arguments: JSON.stringify(calls[index].arguments),
            },
          },
        ],
      }, null));
    }
    return events;
  }

  /**
   * Write the events that end an answer: its finish reason, its usage, and [DONE].
   *
   * :param id: The completion id.
   * :param model: The model name.
   * :param kind: "calls" or "reply".
   * :param usage: Token counts, or null.
   * :return: The events.
   */
  static end(id, model, kind, usage) {
    const events = [EventStream.chunk(id, model, {}, kind === "calls" ? "tool_calls" : "stop")];
    if (usage) {
      events.push(EventStream.event({id: id, object: "chat.completion.chunk", model: model, choices: [], usage: usage}));
    }
    events.push("data: [DONE]\n\n");
    return events;
  }

  static encode(answer, model, id, usage) {
    const body = answer.kind === "calls"
      ? EventStream.calls(id, model, answer.calls)
      : EventStream.text(id, model, answer.text);
    return [...body, ...EventStream.end(id, model, answer.kind, usage)];
  }
}
