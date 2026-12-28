// The chat popup: a round launcher in the corner that opens Cô Ba's chat panel, with
// suggestions to start from and NoKey's status in the header. The runtime fills the
// panel's chat; this file opens, closes and labels it, and chat-live.js shows each turn
// as it runs. Every answer comes from the assistant: the page answers no question itself.
import { ChatLive } from "./chat-live.js";

/**
 * Opens and closes the chat panel and keeps its header in step with the on-device AI.
 */
export class ChatPanel {
  /**
   * What the header says for each of NoKey's states.
   */
  static SUBTITLES = {
    idle: "Ask in any language",
    offer: "Choose how to chat · no key needed",
    declined: "On-device AI is off",
    loading: "Downloading the on-device AI",
    warming: "Getting ready on your device",
    ready: "On your device · no key",
    thinking: "Thinking on your device…",
    error: "On-device AI could not start",
    unsupported: "On-device AI isn't available in this browser",
  };

  static panel = null;
  static launcher = null;
  static opener = null;

  /**
   * Connect the launcher, the panel's buttons and the AI status. Call it once, before
   * the runtime boots, so the panel opens even while the assistant loads.
   */
  static start() {
    ChatPanel.panel = document.querySelector("#assistant");
    ChatPanel.launcher = document.querySelector("#chat-launcher");
    if (!ChatPanel.panel || !ChatPanel.launcher) {
      return;
    }
    for (const button of document.querySelectorAll("#chat-launcher, .js-open-chat")) {
      button.addEventListener("click", () => ChatPanel.open(button));
    }
    document.querySelector("#chat-close").addEventListener("click", () => ChatPanel.close());
    document.querySelector("#chat-settings-button").addEventListener("click", () => ChatPanel.toggleSettings());
    ChatPanel.panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        if (!document.querySelector("#chat-settings").hidden) {
          ChatPanel.toggleSettings(false);
        } else {
          ChatPanel.close();
        }
      }
    });
    window.addEventListener("nokey:state", (event) => ChatPanel.showAi(event.detail));
  }

  /**
   * Open the panel and put focus where the visitor will start.
   *
   * :param opener: The button that opened it, to give focus back to on close.
   */
  static open(opener) {
    const panel = ChatPanel.panel;
    ChatPanel.opener = opener || ChatPanel.launcher;
    panel.classList.remove("is-closing");
    panel.hidden = false;
    // A turn's bubble cannot be measured while the panel is closed.
    requestAnimationFrame(() => ChatLive.fit(true));
    for (const button of document.querySelectorAll("#chat-launcher, .js-open-chat")) {
      button.setAttribute("aria-expanded", "true");
    }
    // The download offer comes first when it shows; otherwise the message box.
    const choice = panel.querySelector(".nokey-offer:not([hidden]) .nokey-choice");
    const input = panel.querySelector("#ns-input");
    (choice || input || panel.querySelector("#chat-close")).focus({preventScroll: true});
  }

  /**
   * Close the panel, with a short exit animation, and give focus back to its opener.
   */
  static close() {
    const panel = ChatPanel.panel;
    if (panel.hidden) {
      return;
    }
    for (const button of document.querySelectorAll("#chat-launcher, .js-open-chat")) {
      button.setAttribute("aria-expanded", "false");
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finish = () => {
      panel.hidden = true;
      panel.classList.remove("is-closing");
    };
    if (reduce) {
      finish();
    } else {
      panel.classList.add("is-closing");
      panel.addEventListener("animationend", finish, {once: true});
    }
    (ChatPanel.opener || ChatPanel.launcher).focus({preventScroll: true});
  }

  /**
   * Show or hide the settings drawer over the chat.
   *
   * :param show: True to show, false to hide, or undefined to toggle.
   */
  static toggleSettings(show) {
    const drawer = document.querySelector("#chat-settings");
    const button = document.querySelector("#chat-settings-button");
    const next = show === undefined ? drawer.hidden : show;
    drawer.hidden = !next;
    button.setAttribute("aria-expanded", String(next));
    if (next) {
      drawer.querySelector("button, summary, input")?.focus();
    } else {
      button.focus();
    }
  }

  /**
   * Show the on-device AI's state in the header and on the launcher.
   *
   * :param detail: NoKey's state event detail: state, text and percent.
   */
  static showAi(detail) {
    const state = detail.state;
    const group = state === "warming" || state === "loading" ? "loading" : state;
    ChatPanel.panel.dataset.ai = group;
    ChatPanel.launcher.dataset.ai = group;
    let text = ChatPanel.SUBTITLES[state] || detail.text;
    if (state === "loading" && Number.isFinite(detail.percent)) {
      text = `${text} · ${detail.percent}%`;
    }
    document.querySelector("#chat-subtitle-text").textContent = text;
  }

  /**
   * Connect the suggestions once the runtime has drawn the chat: a suggestion sends its
   * words as the visitor's message, and the suggestions go away after the first message.
   * ChatLive.watchTurns() shows the turns themselves.
   */
  static chatReady() {
    const suggestions = document.querySelector("#chat-suggestions");
    const input = document.querySelector("#ns-input");
    const send = document.querySelector("#ns-send");
    const messages = document.querySelector("#ns-msgs");
    if (!suggestions || !input || !send) {
      return;
    }
    // The runtime puts its own placeholder back after each turn; keep ours.
    const placeholder = "Ask in any language…";
    input.setAttribute("placeholder", placeholder);
    input.setAttribute("aria-label", "Message to Cô Ba");
    new MutationObserver(() => {
      if (input.getAttribute("placeholder") === "Type a request…") {
        input.setAttribute("placeholder", placeholder);
      }
    }).observe(input, {attributes: true, attributeFilter: ["placeholder"]});
    for (const chip of suggestions.querySelectorAll(".chip")) {
      chip.addEventListener("click", () => {
        input.value = chip.textContent;
        input.dispatchEvent(new Event("input", {bubbles: true}));
        send.click();
      });
    }
    const update = () => {
      suggestions.hidden = !!messages?.querySelector(".ns-msg.user");
    };
    if (messages) {
      new MutationObserver(update).observe(messages, {childList: true});
    }
    update();
  }
}
