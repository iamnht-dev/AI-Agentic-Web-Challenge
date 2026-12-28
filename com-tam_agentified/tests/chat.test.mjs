// Checks that the Demo_Site's chat answers no message itself (Requirement 1.2), and that
// a suggestion goes to the runtime as the visitor's message (Requirement 1.3).
//
// The page's chat code runs on stub DOM elements, wired as site.js wires it once the
// runtime has drawn the chat. RuntimeChat stands in for that chat: it takes a message
// the way runtime/ui.js does and never answers, so a reply in the chat could only come
// from the page's own code.
//
// Run: npm test, or node --test com-tam_agentified/tests/chat.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { EnterKey } from "../runtime/enter-key.js";
import { StubDocument } from "./stub_document.mjs";
import { StubMutationObserver } from "./stub_mutation_observer.mjs";

const HTML = await readFile(new URL("../index.html", import.meta.url), "utf8");
// The chat code uses these browser globals, so it loads after them.
globalThis.document = StubDocument.fromHtml(HTML);
globalThis.window = new EventTarget();
globalThis.MutationObserver = StubMutationObserver;
const { ChatPanel } = await import("../chat-panel.js");
const { ChatLive } = await import("../chat-live.js");

/**
 * The suggestions' words, in index.html's order.
 */
const SUGGESTIONS = [...HTML.matchAll(/<button\b[^>]*\bclass="chip"[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);

/**
 * A stand-in for the chat the runtime draws in the page (runtime/ui.js): the message
 * list, the input and the send button, which the page finds by their ids. It leaves out
 * the runtime's first message.
 *
 * As in the runtime, clicking send or pressing Enter sends the input's text: the input
 * is emptied, the text shows as the visitor's message, and a turn starts with it. The
 * stand-in never answers.
 */
class RuntimeChat {
  /**
   * Draw the chat and give the page its elements.
   */
  constructor() {
    this.messages = document.createElement("div");
    this.input = document.createElement("input");
    this.send = document.createElement("button");
    // What the runtime saw, in order: ["input", text] when the input announced its text,
    // and ["send", text] when send was clicked with that text in the input.
    this.log = [];
    // The text of each turn it started: the visitor messages that reached the runtime.
    this.turns = [];
    document.provide("#ns-msgs", [this.messages]);
    document.provide("#ns-input", [this.input]);
    document.provide("#ns-send", [this.send]);
    this.messages.provide(".ns-msg.user", []);
    this.input.addEventListener("input", () => this.log.push(["input", this.input.value]));
    this.input.addEventListener("keydown", (event) => {
      if (EnterKey.sendsMessage(event)) {
        this.sendInput();
      }
    });
    this.send.addEventListener("click", () => {
      this.log.push(["send", this.input.value]);
      this.sendInput();
    });
  }

  /**
   * Send the input's text, as the runtime's send() does.
   */
  sendInput() {
    const text = this.input.value.trim();
    if (!text) {
      return;
    }
    this.input.value = "";
    const bubble = document.createElement("div");
    bubble.className = "ns-msg user";
    bubble.textContent = text;
    this.messages.append(bubble);
    this.changed([bubble], []);
    this.turns.push(text);
  }

  /**
   * Start a new chat: the runtime's "New chat" button removes the messages.
   */
  newChat() {
    const removed = this.messages.children;
    this.messages.replaceChildren();
    this.changed([], removed);
  }

  /**
   * Type a text in the input, which fires "input" as typing does.
   *
   * :param text: The text.
   */
  type(text) {
    this.input.value = text;
    this.input.dispatchEvent(new Event("input", {bubbles: true}));
  }

  /**
   * Press Enter in the input.
   */
  pressEnter() {
    this.input.dispatch("keydown", {type: "keydown", key: "Enter", isComposing: false, keyCode: 13});
  }

  /**
   * Report a change of the message list to the page's observers, and keep the page's
   * search for the visitor's messages in step.
   *
   * :param added: The nodes added.
   * :param removed: The nodes removed.
   */
  changed(added, removed) {
    this.messages.provide(".ns-msg.user", this.messages.children.filter((node) => node.classList.contains("user")));
    StubMutationObserver.notify(this.messages, [{type: "childList", target: this.messages, addedNodes: added, removedNodes: removed}]);
  }

  /**
   * Describe the messages in the chat.
   *
   * :return: "<class>: <text>" for each.
   */
  shown() {
    return this.messages.children.map((node) => `${node.className}: ${node.textContent}`);
  }
}

/**
 * Give the page new suggestion buttons with index.html's words.
 *
 * :return: The buttons.
 */
function suggestionButtons() {
  const chips = SUGGESTIONS.map((text) => {
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.textContent = text;
    return chip;
  });
  document.querySelector("#chat-suggestions").provide(".chip", chips);
  return chips;
}

/**
 * Wait until the observers, promises and timers the page has started have run.
 *
 * :return: A promise.
 */
function settled() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

test("the chat answers no message itself: each one reaches the runtime, and the page adds no reply", async () => {
  const chat = new RuntimeChat();
  const chips = suggestionButtons();
  // What site.js runs once the runtime has drawn the chat.
  ChatLive.watchTurns();
  ChatPanel.chatReady();
  // Typed questions, sent with Enter and with the send button, then each suggestion.
  const sends = [
    ["Có món nào chay không?", () => {
      chat.type("Có món nào chay không?");
      chat.pressEnter();
    }],
    ["Which dish is the cheapest?", () => {
      chat.type("Which dish is the cheapest?");
      chat.send.click();
    }],
    ...chips.map((chip) => [chip.textContent, () => chip.click()]),
  ];
  for (const [text, send] of sends) {
    chat.newChat();
    send();
    await settled();
    // Only the runtime adds a reply, and the stand-in adds none.
    assert.deepEqual(chat.shown(), [`ns-msg user: ${text}`], `the chat after "${text}"`);
  }
  assert.deepEqual(chat.turns, sends.map(([text]) => text));
});

test("a suggestion puts its words in the input and clicks send", async () => {
  const chat = new RuntimeChat();
  const chips = suggestionButtons();
  ChatPanel.chatReady();
  const suggestions = document.querySelector("#chat-suggestions");
  assert.ok(chips.length > 0, "index.html has no suggestions");
  for (const chip of chips) {
    chat.newChat();
    await settled();
    assert.equal(suggestions.hidden, false, "a new chat shows the suggestions");
    chat.log = [];
    chip.click();
    // The input announces the words, as typing does, and send is clicked with them.
    assert.deepEqual(chat.log, [["input", chip.textContent], ["send", chip.textContent]]);
    await settled();
    assert.equal(suggestions.hidden, true, "the suggestions go once a message is sent");
  }
  assert.deepEqual(chat.turns, SUGGESTIONS);
});
