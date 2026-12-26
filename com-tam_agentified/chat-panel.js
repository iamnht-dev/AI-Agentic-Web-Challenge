// The chat popup: a round launcher in the corner that opens Cô Ba's chat panel, with
// suggestions to start from and NoKey's status in the header. The runtime fills the
// panel's chat; this file opens, closes and labels it. When the AI can't answer yet, or
// can't run on this device, the suggestions get answers from the page's own data.
import { App } from "./script.js";
import { Answers } from "./answers.js";
import { EnterKey } from "./runtime/enter-key.js";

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
    unsupported: "Quick answers only on this device",
  };

  static panel = null;
  static launcher = null;
  static opener = null;

  /**
   * What the live line says at each step of a turn: by NoKey's phase, or by the name of
   * the tool the assistant uses.
   */
  static STEPS = {
    reading: "Reading your message",
    reviewing: "Checking the result",
    planning: "Thinking",
    tool: "Working on it",
    writing: "Typing",
    website_get_restaurant_state: "Checking the menu and your order",
    website_add_to_cart: "Adding to your order",
    website_set_cart_quantities: "Updating your order",
    website_place_demo_order: "Getting your order ready to confirm",
  };

  /**
   * How often the reply being typed is drawn again, in milliseconds. Each drawing costs
   * the on-device model a little GPU time, so it is not drawn for every word.
   */
  static DRAFT_MS = 80;

  /**
   * The running turn: the runtime's status line with this panel's parts in it, and the
   * reply typed so far. Null between turns.
   */
  static live = null;

  /**
   * The runtime's Markdown renderer, so the reply being typed looks like the answer that
   * replaces it. Loaded once the runtime has booted.
   */
  static renderMarkdown = null;

  /**
   * Tells whether the AI can answer now. site.js sets it once the assistant boots.
   */
  static isAiReady = () => false;

  /**
   * The suggestions' answers from the page's data, in each suggestion's language, as
   * {intro, items, outro}: always right, instant, and with no AI. Questions about facts
   * the page knows always get these. The group order goes to the AI when it can answer,
   * since it shows the assistant acting on the page.
   */
  static QUICK = {
    "not-spicy": () => ({
      intro: "Món không cay:",
      items: ChatPanel.dishes().filter((item) => !item.spicy).map((item) => item.name),
      outro: `Món cay duy nhất: ${ChatPanel.dishes().filter((item) => item.spicy).map((item) => item.name).join(", ")}.`,
    }),
    "group-demo": () => {
      const result = App.page.addItems([
        {id: "suon-bi-cha", quantity: 1, person: "Minh"},
        {id: "chay", quantity: 1, person: "Lan"},
      ]);
      if (!result.ok) {
        return {intro: result.reason, items: []};
      }
      return {
        intro: "Added to your order:",
        items: [`Minh: 1 × ${App.findItem("suon-bi-cha").name}`, `Lan: 1 × ${App.findItem("chay").name}`],
        outro: `Subtotal: ${result.cart.subtotal}`,
      };
    },
    "vegetarian": () => ({
      intro: "Plats végétariens :",
      items: ChatPanel.dishes().filter((item) => /vegetarian|vegan/i.test(item.dietary))
        .map((item) => (/vegan/i.test(item.dietary) ? `${item.name} (végan)` : item.name)),
    }),
    "hours": () => ({
      intro: "",
      items: [
        `営業時間：毎日 ${App.clock(App.OPEN)}〜${App.clock(App.CLOSE)}（ベトナム時間）`,
        `受け取り・配達の最終時刻：${App.clock(App.LAST_ORDER)}`,
      ],
    }),
  };

  /**
   * The menu's plates and sides, without the drinks: the suggestions ask about dishes.
   *
   * :return: The menu items that are not drinks.
   */
  static dishes() {
    return App.MENU.filter((item) => item.category !== "drink");
  }

  /**
   * Suggestions the AI answers when it can, rather than the page.
   */
  static AI_SUGGESTIONS = new Set(["group-demo"]);

  /**
   * The note under a page answer, in the suggestion's language.
   */
  static QUICK_TAGS = {
    vi: "Trả lời nhanh từ menu · không dùng AI",
    en: "Quick answer from the menu · no AI",
    fr: "Réponse rapide du menu · sans IA",
    ja: "メニューからの自動回答 · AI 不使用",
  };

  /**
   * Show a suggestion and the page's answer in the chat, one item per line.
   *
   * :param chip: The suggestion's button.
   */
  static quickAnswer(chip) {
    const messages = document.querySelector("#ns-msgs");
    const make = ChatPanel.QUICK[chip.dataset.quick];
    if (!messages || !make) {
      return;
    }
    const content = make();
    const question = document.createElement("div");
    question.className = "ns-msg user";
    question.textContent = chip.textContent;
    const answer = document.createElement("div");
    answer.className = "ns-msg bot quick-answer";
    answer.setAttribute("lang", chip.lang || "en");
    if (content.intro) {
      const intro = document.createElement("p");
      intro.textContent = content.intro;
      answer.append(intro);
    }
    if (content.items.length) {
      const list = document.createElement("ul");
      for (const entry of content.items) {
        const item = document.createElement("li");
        item.textContent = entry;
        list.append(item);
      }
      answer.append(list);
    }
    if (content.outro) {
      const outro = document.createElement("p");
      outro.textContent = content.outro;
      answer.append(outro);
    }
    const tag = document.createElement("small");
    tag.className = "quick-tag";
    tag.textContent = ChatPanel.QUICK_TAGS[chip.lang] || ChatPanel.QUICK_TAGS.en;
    answer.append(tag);
    messages.append(question, answer);
    messages.scrollTop = messages.scrollHeight;
  }

  /**
   * Show a question the menu itself answered, the same way as a suggestion's answer.
   *
   * :param text: The visitor's message.
   * :param content: The answer from Answers.reply(): intro, items, outro and lang.
   */
  static showAnswer(text, content) {
    const messages = document.querySelector("#ns-msgs");
    if (!messages) {
      return;
    }
    const question = document.createElement("div");
    question.className = "ns-msg user";
    question.textContent = text;
    const answer = document.createElement("div");
    answer.className = "ns-msg bot quick-answer";
    answer.setAttribute("lang", content.lang || "en");
    if (content.intro) {
      const intro = document.createElement("p");
      intro.textContent = content.intro;
      answer.append(intro);
    }
    if (content.items.length) {
      const list = document.createElement("ul");
      for (const entry of content.items) {
        const item = document.createElement("li");
        item.textContent = entry;
        list.append(item);
      }
      answer.append(list);
    }
    if (content.outro) {
      const outro = document.createElement("p");
      outro.textContent = content.outro;
      answer.append(outro);
    }
    const tag = document.createElement("small");
    tag.className = "quick-tag";
    tag.textContent = ChatPanel.QUICK_TAGS[content.lang] || ChatPanel.QUICK_TAGS.en;
    answer.append(tag);
    messages.append(question, answer);
    messages.scrollTop = messages.scrollHeight;
  }

  /**
   * Answer from the menu when the question is one the menu can settle, and stop the
   * model from answering it. A small model repeats an earlier list: asked which soups
   * there are, it answered with the vegetarian plates.
   *
   * :param event: The keydown or the send button's click, in the capture phase.
   */
  static tryKnown(event) {
    const input = document.querySelector("#ns-input");
    const busy = document.querySelector(".ns-inputbar")?.dataset.turnActive === "true";
    if (!input || busy) {
      return;
    }
    const text = input.value.trim();
    const content = Answers.reply(text);
    if (!content) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    input.value = "";
    ChatPanel.showAnswer(text, content);
  }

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
    requestAnimationFrame(() => ChatPanel.fit(true));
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
   * Watch the chat for the runtime's status line, which it shows while a turn runs, and
   * show a live bubble in it instead: a spinner and dots that keep moving, the step in
   * words, the model's plan as it writes it, then the reply as it is typed. The bubble
   * grows and shrinks smoothly to fit, so nothing in the chat jumps. The runtime removes
   * the line and shows the answer in the same moment, so the typed reply becomes it.
   */
  static watchTurns() {
    const messages = document.querySelector("#ns-msgs");
    if (!messages) {
      return;
    }
    import("./runtime/cruse-render.js").then((module) => {
      ChatPanel.renderMarkdown = module.renderMarkdown;
    }).catch(() => {
      // Plain text then.
    });
    new MutationObserver((records) => {
      let ended = null;
      const added = [];
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) {
            continue;
          }
          if (node.classList.contains("ns-turn-status")) {
            ChatPanel.startLive(node);
          } else if (node.classList.contains("bot")) {
            added.push(node);
          }
        }
        for (const node of record.removedNodes) {
          if (ChatPanel.live && node === ChatPanel.live.root) {
            ended = ChatPanel.live;
            ChatPanel.stopLive();
          }
        }
      }
      // The runtime removes the bubble and adds the answer in one step, before the page
      // is drawn again: the answer starts at the bubble's size and eases to its own.
      if (ended && added.length) {
        ChatPanel.settle(added[0], ended);
      }
    }).observe(messages, {childList: true});
    // A visitor who scrolls takes the chat back: it stops following the newest words.
    for (const name of ["wheel", "touchstart", "keydown"]) {
      messages.addEventListener(name, () => {
        ChatPanel.followUntil = 0;
      }, {passive: true});
    }
    window.addEventListener("nokey:progress", (event) => ChatPanel.onProgress(event.detail || {}));
    window.addEventListener("resize", () => ChatPanel.fit(true));
  }

  /**
   * Make an element with a class.
   *
   * :param tag: The tag name.
   * :param name: The class.
   * :return: The element.
   */
  static part(tag, name) {
    const element = document.createElement(tag);
    element.className = name;
    return element;
  }

  /**
   * Put the live bubble in the runtime's new status line.
   *
   * :param root: The status line.
   */
  static startLive(root) {
    ChatPanel.stopLive();
    const bubble = ChatPanel.part("div", "live-bubble");
    const inner = ChatPanel.part("div", "live-inner");
    const head = ChatPanel.part("div", "live-head");
    const spinner = ChatPanel.part("span", "live-spinner");
    spinner.setAttribute("aria-hidden", "true");
    const words = ChatPanel.part("span", "live-words");
    const dots = ChatPanel.part("span", "live-dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
    head.append(spinner, words, dots);
    // The plan and the typed reply change with every word: screen readers hear the
    // step instead, and then the answer.
    const plan = ChatPanel.part("div", "live-plan");
    plan.setAttribute("aria-hidden", "true");
    const draft = ChatPanel.part("div", "live-draft");
    draft.setAttribute("aria-hidden", "true");
    inner.append(head, plan, draft);
    bubble.append(inner);
    root.append(bubble);
    // NoKey pauses the page's animations while the model works, except in "nokey-live".
    root.classList.add("live-turn", "nokey-live");
    ChatPanel.live = {
      root: root,
      bubble: bubble,
      inner: inner,
      words: words,
      plan: plan,
      draft: draft,
      text: "",
      typing: false,
      width: 0,
      height: 0,
      pinned: true,
      timer: 0,
      observer: null,
    };
    const runtimeText = root.querySelector(".ns-turn-status-text");
    if (runtimeText) {
      const follow = () => ChatPanel.fromRuntime(runtimeText.textContent);
      ChatPanel.live.observer = new MutationObserver(follow);
      ChatPanel.live.observer.observe(runtimeText, {childList: true, characterData: true, subtree: true});
      follow();
    }
    if (!words.textContent) {
      ChatPanel.say(ChatPanel.STEPS.reading);
    }
    ChatPanel.fit(true);
  }

  /**
   * Forget the finished turn.
   */
  static stopLive() {
    const live = ChatPanel.live;
    if (!live) {
      return;
    }
    clearTimeout(live.timer);
    live.observer?.disconnect();
    ChatPanel.live = null;
  }

  /**
   * Size the bubble to what it holds, with a short transition, so it grows smoothly
   * instead of jumping. Its width only grows during a turn: a new step's shorter words,
   * or the first words of the reply, do not make it wobble. The answer that replaces it
   * eases to its own size (settle). Keeps the chat scrolled to the bottom while the
   * bubble grows, unless the visitor has scrolled up.
   *
   * :param instant: True to size it at once, with no transition.
   */
  static fit(instant = false) {
    const live = ChatPanel.live;
    const messages = live && live.root.parentElement;
    if (!messages || !messages.clientWidth) {
      return;
    }
    const pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
    const list = getComputedStyle(messages);
    const box = getComputedStyle(live.bubble);
    const sides = (style, a, b) => parseFloat(style[a]) + parseFloat(style[b]);
    const extraX = sides(box, "paddingLeft", "paddingRight") + sides(box, "borderLeftWidth", "borderRightWidth");
    const extraY = sides(box, "paddingTop", "paddingBottom") + sides(box, "borderTopWidth", "borderBottomWidth");
    // The same widest size as the answer that replaces it: 88% of the chat, as in styles.css.
    const widest = Math.floor((messages.clientWidth - sides(list, "paddingLeft", "paddingRight")) * 0.88);
    live.inner.style.maxWidth = `${widest - extraX}px`;
    const natural = Math.ceil(live.inner.getBoundingClientRect().width) + extraX;
    const width = Math.max(natural, live.width);
    const height = Math.ceil(live.inner.getBoundingClientRect().height) + extraY;
    live.width = width;
    live.height = height;
    live.pinned = pinned;
    if (instant) {
      live.bubble.style.transition = "none";
    }
    live.bubble.style.width = `${width}px`;
    live.bubble.style.height = `${height}px`;
    if (instant) {
      void live.bubble.offsetWidth;
      live.bubble.style.transition = "";
    }
    if (pinned) {
      ChatPanel.follow(messages);
    }
  }

  /**
   * Until when the chat keeps its newest words in view, as performance.now().
   */
  static followUntil = 0;
  static following = false;

  /**
   * Keep the chat scrolled to the bottom while a bubble's size changes, every frame,
   * for a little longer than its transition.
   *
   * :param messages: The chat's message list.
   */
  static follow(messages) {
    ChatPanel.followUntil = Math.max(ChatPanel.followUntil, performance.now() + 340);
    if (ChatPanel.following) {
      return;
    }
    ChatPanel.following = true;
    messages.classList.add("is-following");
    const step = () => {
      if (performance.now() < ChatPanel.followUntil) {
        messages.scrollTop = messages.scrollHeight;
        requestAnimationFrame(step);
      } else {
        ChatPanel.following = false;
        messages.classList.remove("is-following");
      }
    };
    requestAnimationFrame(step);
  }

  /**
   * Ease the answer from the live bubble's last size to its own, so the hand-over does
   * not jump when the answer is narrower or has one more line.
   *
   * :param bubble: The answer's bubble, just added.
   * :param ended: The finished turn, with its bubble's last width and height.
   */
  static settle(bubble, ended) {
    const from = {width: ended.width, height: ended.height};
    const to = bubble.getBoundingClientRect();
    if (!from.width || !from.height || (Math.abs(to.width - from.width) < 2 && Math.abs(to.height - from.height) < 2)) {
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      return;
    }
    bubble.classList.add("is-settling");
    bubble.style.width = `${from.width}px`;
    bubble.style.height = `${from.height}px`;
    void bubble.offsetWidth;
    bubble.style.transition = "width .24s cubic-bezier(.3, .6, .3, 1), height .24s cubic-bezier(.3, .6, .3, 1)";
    bubble.style.width = `${to.width}px`;
    bubble.style.height = `${to.height}px`;
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        bubble.classList.remove("is-settling");
        bubble.style.width = "";
        bubble.style.height = "";
        bubble.style.transition = "";
      }
    };
    bubble.addEventListener("transitionend", finish, {once: true});
    setTimeout(finish, 400);
    if (ended.pinned && bubble.parentElement) {
      ChatPanel.follow(bubble.parentElement);
    }
  }

  /**
   * Follow the runtime's own status, which every model gives, in this panel's words.
   *
   * :param text: The runtime's status text, such as "Running Website Add To Cart…".
   */
  static fromRuntime(text) {
    const value = String(text || "").trim();
    const tool = /^(?:Running|Checking|Asking|Contacting) (.+?)…?$/.exec(value);
    if (tool) {
      // A new step starts: words from an earlier one were not the answer.
      ChatPanel.clearDraft();
      ChatPanel.say(ChatPanel.stepForTool(tool[1]));
    } else if (/^Planning your request/.test(value)) {
      ChatPanel.say(ChatPanel.STEPS.reading);
    } else if (/finished; reviewing the result/.test(value)) {
      ChatPanel.say(ChatPanel.STEPS.reviewing);
    } else if (/finished; bringing the answer together/.test(value)) {
      ChatPanel.say(ChatPanel.STEPS.writing);
    } else if (/is working…?$/.test(value)) {
      ChatPanel.say(ChatPanel.STEPS.planning);
    } else if (value) {
      ChatPanel.say(value.replace(/…$/, ""));
    }
  }

  /**
   * Name what a tool does, from the name the runtime shows, such as "Website Add To Cart".
   *
   * :param shown: The tool's name as shown.
   * :return: The step's words.
   */
  static stepForTool(shown) {
    const name = String(shown).trim().toLowerCase().replace(/[\s-]+/g, "_");
    return ChatPanel.STEPS[name] || ChatPanel.STEPS.tool;
  }

  /**
   * Follow the on-device model, which tells more than the runtime: what it plans, and
   * which tool it chose while it is still writing the call.
   *
   * :param detail: NoKey's progress: phase, plan and tool.
   */
  static onProgress(detail) {
    if (!ChatPanel.live) {
      return;
    }
    if (detail.phase === "reading") {
      ChatPanel.say(detail.afterTool ? ChatPanel.STEPS.reviewing : ChatPanel.STEPS.reading);
    } else if (detail.phase === "planning") {
      ChatPanel.say(ChatPanel.STEPS.planning);
      ChatPanel.showPlan(detail.plan);
    } else if (detail.phase === "tool") {
      ChatPanel.say(ChatPanel.STEPS[detail.tool] || ChatPanel.STEPS.tool);
      ChatPanel.showPlan(detail.plan);
    } else if (detail.phase === "writing") {
      ChatPanel.say(ChatPanel.STEPS.writing);
      ChatPanel.showPlan(detail.plan);
    } else if (detail.phase === "done" && ChatPanel.live.typing) {
      // The whole reply is written: show all of it now, the size it will keep.
      clearTimeout(ChatPanel.live.timer);
      ChatPanel.drawDraft(true);
    }
  }

  /**
   * Show the step in words, fading the new words in.
   *
   * :param text: The step's words, without an ellipsis.
   */
  static say(text) {
    const live = ChatPanel.live;
    if (!live || !text || live.words.textContent === text) {
      return;
    }
    live.words.textContent = text;
    live.words.classList.remove("is-new");
    // Read the layout once, so the fade starts again.
    void live.words.offsetWidth;
    live.words.classList.add("is-new");
    ChatPanel.fit();
  }

  /**
   * Show the model's plan, as far as it has written it. The last plan stays until the
   * next one has started, so the bubble does not shrink between steps.
   *
   * :param text: The plan.
   */
  static showPlan(text) {
    const live = ChatPanel.live;
    // A one-word plan, such as "reply", says nothing worth showing.
    const value = String(text || "").trim();
    if (!live || value.split(/\s+/).length < 2) {
      return;
    }
    const shown = value.charAt(0).toUpperCase() + value.slice(1);
    if (live.plan.textContent !== shown) {
      live.plan.textContent = shown;
      ChatPanel.fit();
    }
  }

  /**
   * Add a piece of the reply the assistant is writing. The runtime gives each piece of
   * the top agent's answer here, for any model.
   *
   * :param piece: The new text.
   */
  static typed(piece) {
    const live = ChatPanel.live;
    if (!live || !piece) {
      return;
    }
    live.text += piece;
    if (!live.timer) {
      live.timer = setTimeout(() => ChatPanel.drawDraft(false), ChatPanel.DRAFT_MS);
    }
  }

  /**
   * Draw the reply typed so far, with a caret after the last word while it is still
   * being written.
   *
   * :param finished: True when the reply is complete: no caret then.
   */
  static drawDraft(finished = false) {
    const live = ChatPanel.live;
    if (!live) {
      return;
    }
    live.timer = 0;
    const text = live.text.trim();
    if (!text) {
      return;
    }
    if (ChatPanel.renderMarkdown) {
      ChatPanel.renderMarkdown(live.draft, text);
    } else {
      live.draft.textContent = text;
    }
    if (!finished) {
      let last = live.draft;
      while (last.lastElementChild && /^(P|UL|OL|LI|DIV|TABLE|THEAD|TBODY|TR|TD|TH|BLOCKQUOTE|PRE)$/.test(last.lastElementChild.tagName)) {
        last = last.lastElementChild;
      }
      last.append(ChatPanel.part("span", "live-caret"));
    }
    live.typing = true;
    live.root.classList.add("is-typing");
    ChatPanel.fit();
  }

  /**
   * Drop the words typed in an earlier step of the turn.
   */
  static clearDraft() {
    const live = ChatPanel.live;
    if (!live || !live.text) {
      return;
    }
    clearTimeout(live.timer);
    live.timer = 0;
    live.text = "";
    live.typing = false;
    live.draft.replaceChildren();
    live.root.classList.remove("is-typing");
    ChatPanel.fit();
  }

  /**
   * Connect the suggestions once the runtime has drawn the chat: a suggestion sends its
   * words as the visitor's message, and the suggestions go away after the first message.
   */
  static chatReady() {
    ChatPanel.watchTurns();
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
    // Before the runtime's own listeners, so a question the menu can answer never reaches
    // the model.
    input.addEventListener("keydown", (event) => {
      if (EnterKey.sendsMessage(event)) {
        ChatPanel.tryKnown(event);
      }
    }, true);
    send.addEventListener("click", (event) => ChatPanel.tryKnown(event), true);
    new MutationObserver(() => {
      if (input.getAttribute("placeholder") === "Type a request…") {
        input.setAttribute("placeholder", placeholder);
      }
    }).observe(input, {attributes: true, attributeFilter: ["placeholder"]});
    for (const chip of suggestions.querySelectorAll(".chip")) {
      chip.addEventListener("click", () => {
        const quick = chip.dataset.quick;
        if (quick && (!ChatPanel.AI_SUGGESTIONS.has(quick) || !ChatPanel.isAiReady())) {
          ChatPanel.quickAnswer(chip);
          return;
        }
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
