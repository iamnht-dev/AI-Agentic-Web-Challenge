// OpenAI-compatible server-sent events, with no browser dependencies so Node tests can
// run it.
//
// The runtime reads NoKey's answers as an OpenAI chat-completions stream: chunks of
// reply text or tool calls, a finish reason, the token counts, then [DONE]. A checked
// reply goes out in short pieces, about 400 characters a second, so the chat shows it
// being typed (Requirement 6.3).

/**
 * Writes an answer as the server-sent events of an OpenAI-compatible streaming reply.
 */
export class EventStream {
  /**
   * The most code points in a streamed text piece. At CHARS_PER_SECOND, a full piece
   * goes out every 60 ms.
   */
  static PIECE = 24;

  /**
   * How fast the chat types out a checked reply, in code points a second.
   */
  static CHARS_PER_SECOND = 400;

  /**
   * A character that may end a piece: white space other than the no-break spaces, which
   * keep an amount such as "45.000 ₫" in one piece.
   */
  static BREAK = /^[^\S\u00a0\u2007\u202f\ufeff]+$/u;

  /**
   * Splits a text into graphemes, the characters a reader sees, such as "ế" written as
   * "e" and two combining marks, or an emoji with its skin tone. It is null on an engine
   * without Intl.Segmenter, where pieces() takes each code point as a character.
   */
  static GRAPHEMES = typeof Intl === "object" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, {granularity: "grapheme"})
    : null;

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
   * Cut a checked reply into the short pieces the chat types out (Requirement 6.3). The
   * responder writes each piece with text(), which gives one event for it, and waits
   * pauseAfter(piece) before the next.
   *
   * - size counts code points, so no piece holds half of a surrogate pair.
   * - A piece ends between graphemes, as GRAPHEMES finds them, so the chat never shows
   *   half a character. Only a grapheme of more than size code points is cut, between
   *   its code points.
   * - Where the text goes on, a piece ends after its last white space, so words arrive
   *   whole. No-break spaces do not end pieces (BREAK). Text with no spaces, such as
   *   Japanese, is cut where the size ends.
   * - No piece is empty, and the pieces join back to the text. An empty text gives none.
   *
   * :param text: The text.
   * :param size: The most code points in a piece: a whole number, 1 or more. Any other
   *   value is a RangeError.
   * :return: The pieces, in order.
   */
  static pieces(text, size) {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError(`A piece size is a whole number of 1 or more, not ${size}`);
    }
    const characters = EventStream.characters(text, size);
    const pieces = [];
    let start = 0;
    while (start < characters.length) {
      // As many characters as fit, then, while the text goes on, back to the last space.
      let end = start;
      let count = 0;
      while (end < characters.length && count + characters[end].size <= size) {
        count += characters[end].size;
        end += 1;
      }
      if (end < characters.length) {
        const space = characters.slice(start, end).findLastIndex((character) => character.space);
        end = space < 0 ? end : start + space + 1;
      }
      pieces.push(characters.slice(start, end).map((character) => character.text).join(""));
      start = end;
    }
    return pieces;
  }

  /**
   * The characters of a text, for pieces(): its graphemes, with a grapheme of more than
   * size code points cut into parts of size code points.
   *
   * :param text: The text.
   * :param size: The most code points in a piece.
   * :return: [{text, size, space}]: each character, its code points, and whether it may
   *   end a piece (BREAK).
   */
  static characters(text, size) {
    const graphemes = EventStream.GRAPHEMES
      ? Array.from(EventStream.GRAPHEMES.segment(text), (part) => part.segment)
      : Array.from(text);
    const characters = [];
    for (const grapheme of graphemes) {
      const points = Array.from(grapheme);
      for (let at = 0; at < points.length; at += size) {
        const part = points.slice(at, at + size).join("");
        characters.push({text: part, size: Math.min(size, points.length - at), space: EventStream.BREAK.test(part)});
      }
    }
    return characters;
  }

  /**
   * The pause after writing a piece of a checked reply, before the next piece, so the
   * chat types the reply out at about CHARS_PER_SECOND. Browsers run a hidden page's
   * timers about once a second, so waiting there slows the reply while no one sees it.
   *
   * :param piece: A piece from pieces().
   * :return: Milliseconds: the piece's code points at CHARS_PER_SECOND, so 60 for a
   *   piece of PIECE code points.
   */
  static pauseAfter(piece) {
    return Array.from(piece).length * 1000 / EventStream.CHARS_PER_SECOND;
  }

  /**
   * Write reply text as events, one for each of its pieces: pieces() with PIECE.
   *
   * :param id: The completion id.
   * :param model: The model name.
   * :param text: The text: a whole reply, or one piece, which gives one event.
   * :return: The events.
   */
  static text(id, model, text) {
    return EventStream.pieces(text, EventStream.PIECE).map((piece) => EventStream.chunk(id, model, {content: piece}, null));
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
