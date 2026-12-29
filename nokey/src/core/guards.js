// The guards on the model's answers before the visitor sees them, with no browser
// dependencies so Node tests can run them.
//
// A 1.7B model can call the same tool again and again, repeat its last reply for a new
// question, name records that a lookup left out, or write a wrong price. NoKey looks at
// each reply here and decides: send it, send a replacement, or ask the model once more
// with a note. Nothing here is written for a site or a question: the notes are fixed
// words, and a replacement is the site's own records or one fixed sentence.
import { Lookup } from "../grounding/lookup.js";
import { Numbers } from "../grounding/numbers.js";
import { ReplyCheck } from "../grounding/reply-check.js";
import { AnswerReader } from "../prompt/answer-reader.js";
import { CompactText } from "../prompt/compact.js";
import { Language } from "../prompt/language.js";
import { MessageConverter } from "../prompt/messages.js";

/**
 * Decides what happens to a reply, and writes the notes that ask the model again.
 */
export class Guards {
  /**
   * The reply NoKey sends when no checked reply is left: the fallback sentence had
   * amounts, its generation failed, or no generation was left to write it.
   */
  static UNCONFIRMED = "I could not confirm this answer. The page shows the details.";

  /**
   * The note after a second call, in one request, that repeats one made since the
   * visitor's message: the model then replies under the reply grammar.
   */
  static REPEATED_CALL_NOTE = "That tool already ran with these arguments, and its result is above. Do not call it again. Reply to the visitor now.";

  /**
   * What the model reads as the result of a call that repeats one made since the
   * visitor's message, in place of a second run (repeatedResult()).
   */
  static SAME_RESULT = "The same as its result above: that call already ran with these arguments for this message, so it did not run again.";

  /**
   * The most characters of an earlier result that repeatedResult() gives again. A
   * longer one stays where it is, above, so the conversation does not outgrow the
   * model's context window.
   */
  static REPEAT_RESULT_CHARS = 800;

  /**
   * Answer calls that all repeat calls made since the visitor's message from their
   * earlier results, in place of a second run by the Runtime: for each call, "Result of
   * <tool>:" with SAME_RESULT and, when it is short, the earlier result again; then the
   * reminder after results, in the visitor's language.
   *
   * :param calls: The calls, as {name, arguments}.
   * :param messages: The request's messages, which hold the earlier results.
   * :param visitor: The visitor's latest message.
   * :return: The text for the model.
   */
  static repeatedResult(calls, messages, visitor) {
    const parts = calls.map((call) => {
      const earlier = MessageConverter.earlierResult(messages, call);
      const compact = earlier === null ? "" : CompactText.of(earlier);
      const body = compact !== "" && compact.length <= Guards.REPEAT_RESULT_CHARS ? `\n${compact}` : "";
      return `Result of ${call.name}:\n${Guards.SAME_RESULT}${body}`;
    });
    return `${parts.join("\n\n")}\n\n${Language.reminder(visitor, true)}`;
  }

  /**
   * The note after a reply that repeats the last turn's reply for a new message
   * (Requirement 5.1).
   */
  static REPEAT_NOTE = "Your reply is the same as your reply to the visitor's previous message, but the new message asks something new. Answer what the new message asks, and call a tool first when you need one.";

  /**
   * The note after a reply that only repeats the visitor's message.
   */
  static ECHO_NOTE = "Your reply only repeats the visitor's message. Answer what it asks, from the site data and the instructions above, and call a tool first when you need one.";

  /**
   * The note after a reply that names records when the lookup returned none.
   */
  static NONE_MATCH_NOTE = `No record matched your lookup, but your reply names records. ${Lookup.NONE_MATCH}`;

  /**
   * The note that asks for the fallback sentence, which the fallback grammar's fixed
   * plan also says (Requirement 4.7).
   */
  static FALLBACK_NOTE = "Your reply still has amounts that the site's data does not give. Write no amount now: in one sentence, tell the visitor that you could not confirm the answer and that the page shows the details.";

  /**
   * The note after a lookup that NoKey did not offer, as when the request's lookups
   * are used up.
   */
  static LOOKUP_LIMIT_NOTE = "Do not look anything else up for this message. Reply to the visitor now, from the results above.";

  /**
   * End a note with the language the reply must be in, as Language.reminder() names it.
   *
   * :param text: The note.
   * :param visitor: The visitor's latest message.
   * :return: The note, then "(Reply in French.)", or, when the code cannot tell the
   *   language, the start of the message to reply in the language of.
   */
  static note(text, visitor) {
    const language = Language.detect(visitor);
    const line = language
      ? `(Reply in ${language}.)`
      : `(Reply in the same language as the visitor's message: "${Language.plainText(visitor).slice(0, 60)}".)`;
    return `${text}\n\n${line}`;
  }

  /**
   * Tell whether a reply repeats the last turn's reply while the visitor asks something
   * else (Requirement 5.1). Replies compare as the visitor sees them, without emoji,
   * and ignoring white space. Visitor messages compare with their white space collapsed.
   *
   * :param reply: The reply's text.
   * :param lastReply: The last turn's {visitor, reply}, as Session keeps it, or null.
   * :param visitor: The visitor's latest message.
   * :return: True when the reply is the same and the message is not.
   */
  static repeats(reply, lastReply, visitor) {
    if (!lastReply) {
      return false;
    }
    const squeezed = (text) => AnswerReader.withoutEmoji(text).replace(/\s+/g, "");
    return squeezed(reply) === squeezed(lastReply.reply)
      && Language.plainText(visitor) !== Language.plainText(lastReply.visitor);
  }

  /**
   * Tell whether a reply only repeats the visitor's question, as a small model sometimes
   * does: the message ends with a question mark, and the two are the same once emoji,
   * white space, punctuation and capitals are left out. A greeting answered with the same
   * greeting, such as "Xin chào" with "Xin chào!", is a reply, so a message with no
   * question mark never counts.
   *
   * :param reply: The reply's text.
   * :param visitor: The visitor's latest message.
   * :return: True when the reply is the question.
   */
  static echoes(reply, visitor) {
    const squeezed = (text) => AnswerReader.withoutEmoji(String(text ?? "")).replace(/[\s\p{P}]+/gu, "").toLowerCase();
    const asked = squeezed(visitor);
    return /[?？؟]\s*$/u.test(String(visitor ?? "")) && asked !== "" && squeezed(reply) === asked;
  }

  /**
   * Drop a reply's first line when it only repeats the visitor's question, as echoes()
   * tells, and other lines follow it: a small model sometimes writes the question, then
   * its answer, and the question's words may say the opposite of the answer.
   *
   * :param reply: The reply's text.
   * :param visitor: The visitor's latest message.
   * :return: The reply without that line and the white space after it, or the reply as
   *   it is.
   */
  static withoutEcho(reply, visitor) {
    const text = String(reply ?? "");
    const lines = text.split(/\r?\n/);
    const rest = lines.slice(1).join("\n").trim();
    return lines.length > 1 && rest !== "" && Guards.echoes(lines[0], visitor) ? rest : text;
  }

  /**
   * Give the numbers the site gave the conversation, which a reply's amounts may use
   * (Requirement 4.5): those of the Data_Index, which holds the tool results and the
   * facts read ahead, and those of the site's own words to the model, its system
   * messages and the notes from the page. NoKey's instructions do not count: the numbers
   * of their examples are only examples.
   *
   * :param messages: The request's messages.
   * :param notes: The notes from the page that the request's visitor messages carry.
   * :param index: The Data_Index.
   * :return: A new Set of the numbers.
   */
  static siteNumbers(messages, notes, index) {
    const texts = (messages ?? []).filter((message) => message?.role === "system").map((message) => MessageConverter.text(message.content));
    const numbers = index.knownNumbers();
    for (const number of Numbers.all([...texts, ...notes].join("\n"))) {
      numbers.add(number);
    }
    return numbers;
  }

  /**
   * Give the numbers of the conversation's visitor messages, as Numbers.all() finds them.
   *
   * :param messages: The request's messages.
   * :return: The numbers, in order.
   */
  static visitorNumbers(messages) {
    const texts = (messages ?? []).filter((message) => message?.role === "user").map((message) => MessageConverter.text(message.content));
    return Numbers.all(texts.join("\n"));
  }

  /**
   * Decide what happens to a reply the model wrote, in the design's order. A guard that
   * asks the model again does so once per request, and only while a generation is left.
   * First, withoutEcho() drops a first line that only repeats the visitor's question,
   * and the steps read what is left; sent as it is, it has the guard "echo-line".
   *
   * 1. A reply to the agent the visitor talks to that repeats() the last turn's gets one
   *    more generation with REPEAT_NOTE, under the whole answer grammar, since the new
   *    message may need a tool (Requirement 5.1). The reply to it goes on through the
   *    steps below, so a second repeat is sent as it is (Requirement 5.2). A reply that
   *    echoes() the visitor's message gets one more generation with ECHO_NOTE, in the
   *    same way, under the whole answer grammar.
   * 2. ReplyCheck.check() reads the reply's names and amounts. Its lookupNames are the
   *    names that the request's lookups without an error returned, or null when none ran.
   * 3. A reply that names records those lookups did not return becomes Lookup.rowsReply()
   *    of the last of them (Requirement 4.2). When it returned no record, the model gets
   *    one more generation with NONE_MATCH_NOTE under the reply grammar, and a reply that
   *    still names stray records, or one with no generation left, becomes UNCONFIRMED.
   * 4. A reply with a wrong amount gets one more generation with the check's
   *    correctionNote(), under the whole answer grammar (Requirement 4.6), while two are
   *    left: one for it and one for a fallback. A wrong amount after that, or with one
   *    generation left, gets the fallback sentence (Requirement 4.7); with none, UNCONFIRMED.
   * 5. Any other reply is sent as it is.
   *
   * :param text: The reply's text as the visitor would see it, without emoji.
   * :param state: {index, lookups, siteNumbers, visitorNumbers, lastReply, visitor, chat,
   *   used, left}: the Data_Index; the results of the request's lookups, from
   *   Lookup.run(), in order; the numbers from siteNumbers() and visitorNumbers(); the
   *   session's lastReply; the visitor's latest message; true when the request is for the
   *   agent the visitor talks to; the Set of the guards, by name, that already asked
   *   again in this request; and the generations left after this reply's.
   * :return: A decision, with guard, the guard's name or null, and verdict, the check's
   *   result, or null when the repeat guard decided before the check:
   *   - {action: "retry", guard, note, mode, verdict}: ask again with the note after the
   *     model's answer, under the whole answer grammar (mode "answer") or the reply's;
   *   - {action: "fallback", guard: "fallback", note, verdict}: ask for the fallback;
   *   - {action: "send", guard, text, replaced, verdict}: send the text, which NoKey wrote
   *     in place of the model's reply when replaced is true.
   */
  static review(written, state) {
    const {index, lookups, visitor, used, left} = state;
    // A first line that only repeats the question goes before anything reads the reply.
    const text = Guards.withoutEcho(written, visitor);
    const dropped = text !== String(written ?? "");
    if (state.chat && !used.has("repeated-reply") && left >= 1 && Guards.repeats(text, state.lastReply, visitor)) {
      return {action: "retry", guard: "repeated-reply", note: Guards.note(Guards.REPEAT_NOTE, visitor), mode: "answer", verdict: null};
    }
    if (state.chat && !used.has("echo") && left >= 1 && Guards.echoes(text, visitor)) {
      return {action: "retry", guard: "echo", note: Guards.note(Guards.ECHO_NOTE, visitor), mode: "answer", verdict: null};
    }
    const ran = lookups.filter((result) => result.ok);
    const verdict = ReplyCheck.check(text, {
      index: index,
      lookupNames: ran.length > 0 ? ran.flatMap((result) => result.names) : null,
      knownNumbers: state.siteNumbers,
      visitorNumbers: state.visitorNumbers,
    });
    const retry = (guard, note, mode) => ({action: "retry", guard: guard, note: Guards.note(note, visitor), mode: mode, verdict: verdict});
    const send = (guard, reply, replaced) => ({action: "send", guard: guard, text: reply, replaced: replaced, verdict: verdict});
    if (verdict.strayNames.length > 0) {
      // Stray names need a lookup that ran, so ran holds one.
      const last = ran[ran.length - 1];
      const rows = Lookup.rowsReply(last);
      if (rows !== "") {
        return send("stray-names", rows, true);
      }
      if (last.rows.length === 0 && !used.has("none-match") && left >= 1) {
        return retry("none-match", Guards.NONE_MATCH_NOTE, "reply");
      }
      return send(last.rows.length === 0 ? "none-match" : "stray-names", Guards.UNCONFIRMED, true);
    }
    if (verdict.wrongAmounts.length > 0) {
      if (!used.has("wrong-amounts") && left >= 2) {
        return retry("wrong-amounts", ReplyCheck.correctionNote(verdict, index), "answer");
      }
      if (left >= 1) {
        return {action: "fallback", guard: "fallback", note: Guards.note(Guards.FALLBACK_NOTE, visitor), verdict: verdict};
      }
      return send("fallback", Guards.UNCONFIRMED, true);
    }
    return send(dropped ? "echo-line" : null, text, false);
  }

  /**
   * Take the fallback sentence the model wrote, unless it cannot stand (Requirement
   * 4.7). The grammar cannot keep amounts out of a text, so a sentence with an amount,
   * an empty one, or one the token limit cut off gives UNCONFIRMED in its place.
   *
   * :param answer: The fallback generation's answer, from AnswerReader.read().
   * :param finishReason: The generation's finish reason.
   * :return: {text, replaced}: the text to send, and whether NoKey wrote it.
   */
  static fallbackReply(answer, finishReason) {
    const text = answer?.kind === "reply" ? AnswerReader.withoutEmoji(answer.text) : "";
    const stands = finishReason !== "length" && text.trim() !== "" && Numbers.moneyAmounts(text).length === 0;
    return stands ? {text: text, replaced: false} : {text: Guards.UNCONFIRMED, replaced: true};
  }
}
