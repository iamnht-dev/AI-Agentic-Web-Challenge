// OpenAI-compatible server-sent events, with no browser dependencies so Node tests can
// run it.
//
// The runtime reads NoKey's answers as an OpenAI chat-completions stream: chunks of
// reply text or tool calls, a finish reason, the token counts, then [DONE].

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

  /**
   * Write an answer from AnswerReader.read() as events.
   *
   * :param answer: {kind: "calls", calls} or {kind: "reply", text}.
   * :param model: The model name to report.
   * :param id: The completion id.
   * :param usage: Token counts to report, or null.
   * :return: The events, ending with [DONE].
   */
  static encode(answer, model, id, usage) {
    const body = answer.kind === "calls"
      ? EventStream.calls(id, model, answer.calls)
      : EventStream.text(id, model, answer.text);
    return [...body, ...EventStream.end(id, model, answer.kind, usage)];
  }
}
