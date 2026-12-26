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
  static answerSchema(tools) {
    const reply = {
      type: "object",
      properties: {
        reply: {type: "string"},
      },
      required: ["reply"],
      additionalProperties: false,
    };
    if (tools.length === 0) {
      return reply;
    }
    const calls = [];
    for (const fn of tools) {
      calls.push({
        type: "object",
        properties: {
          name: {const: fn.name},
          arguments: ToolPrompt.cleanSchema(fn.parameters),
        },
        required: ["name", "arguments"],
        additionalProperties: false,
      });
    }
    return {
      anyOf: [
        {
          type: "object",
          properties: {
            tool_calls: {
              type: "array",
              minItems: 1,
              maxItems: ToolPrompt.MAX_CALLS,
              items: calls.length === 1 ? calls[0] : {anyOf: calls},
            },
          },
          required: ["tool_calls"],
          additionalProperties: false,
        },
        reply,
      ],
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
    for (const key of ["type", "enum", "minimum", "maximum", "maxItems"]) {
      if (schema[key] !== undefined) {
        out[key] = schema[key];
      }
    }
    if (typeof schema.description === "string") {
      out.description = ToolPrompt.cut(schema.description, ToolPrompt.MAX_DESCRIPTION_CHARS);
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
   * Write the instructions NoKey adds to the system prompt: the tools and the two answer
   * shapes.
   *
   * :param tools: The function definitions from usableTools().
   * :return: The text to add.
   */
  static toolInstructions(tools) {
    const lines = [];
    if (tools.length) {
      lines.push("TOOLS. You can call these tools. Each has a name, what it does, and its arguments.");
      for (const fn of tools) {
        lines.push(`- ${fn.name}: ${ToolPrompt.cut(fn.description || "", ToolPrompt.MAX_DESCRIPTION_CHARS)}`);
        lines.push(`  arguments: ${JSON.stringify(ToolPrompt.describeSchema(fn.parameters))}`);
      }
      lines.push("");
    }
    lines.push("HOW TO ANSWER. Answer with JSON only, in one of these shapes:");
    if (tools.length) {
      lines.push(`{"tool_calls":[{"name":"<tool name>","arguments":{...}}]} to call tools. You may list up to ${ToolPrompt.MAX_CALLS} calls, such as one per person in a group. Their results come back in the next message.`);
    }
    lines.push("{\"reply\":\"<text>\"} to answer the visitor, in short Markdown, in the visitor's language.");
    if (tools.length) {
      lines.push("Call a tool first whenever you need a fact. Never put a fact in a reply that no tool result or the visitor gave you.");
    }
    return lines.join("\n");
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
   * :return: The messages to send to the model.
   */
  static messages(messages, tools, memory) {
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
    const extra = ToolPrompt.toolInstructions(tools);
    let system = false;
    for (const message of messages || []) {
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
          push("assistant", raw ?? JSON.stringify({tool_calls: calls}));
        } else {
          const text = ToolPrompt.text(message.content);
          const raw = memory?.get(AnswerMemory.replyKey(text));
          push("assistant", raw ?? JSON.stringify({reply: text}));
        }
      } else if (role === "tool") {
        const name = names.get(message.tool_call_id) || message.name || "a tool";
        const result = ToolPrompt.cut(ToolPrompt.text(message.content), ToolPrompt.MAX_RESULT_CHARS);
        push("user", `Result of ${name}:\n${result}`);
      } else {
        push("user", ToolPrompt.text(message.content));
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
    const start = /^\s*\{\s*"reply"\s*:\s*"/.exec(text);
    if (!start) {
      return text;
    }
    // Drop a half-written escape at the very end, then close the string and read it.
    const body = text.slice(start[0].length).replace(/\\u[0-9a-fA-F]{0,3}$|\\$/, "");
    try {
      return `${JSON.parse(`"${body}"`)}…`;
    } catch {
      return `${body.replace(/\\n/g, "\n").replace(/\\"/g, "\"")}…`;
    }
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
    return `reply:${text}`;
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
  static encode(answer, model, id, usage) {
    const chunk = (delta, finish) => ({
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
    const events = [];
    if (answer.kind === "calls") {
      for (let index = 0; index < answer.calls.length; index += 1) {
        const call = answer.calls[index];
        events.push(EventStream.event(chunk({
          tool_calls: [
            {
              index: index,
              id: EventStream.callId(id, index),
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.arguments),
              },
            },
          ],
        }, null)));
      }
      events.push(EventStream.event(chunk({}, "tool_calls")));
    } else {
      const text = answer.text;
      for (let start = 0; start < text.length; start += EventStream.PIECE) {
        events.push(EventStream.event(chunk({content: text.slice(start, start + EventStream.PIECE)}, null)));
      }
      events.push(EventStream.event(chunk({}, "stop")));
    }
    if (usage) {
      events.push(EventStream.event({id: id, object: "chat.completion.chunk", model: model, choices: [], usage: usage}));
    }
    events.push("data: [DONE]\n\n");
    return events;
  }
}
