// Mounts the assistant inside the existing page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from assistant-section.html.
// reviewDetails() below uses App, the class the page script exports. This is the URL
// index.html loads it from, so both share the one page object.
import { App } from "./script.js";
import { Answers } from "./answers.js";
// NoKey answers the default router's requests with a model in this browser, so a
// visitor can chat with no key. It must be installed before the runtime boots.
import { NoKey } from "./nokey/nokey.js";
import { ChatPanel } from "./chat-panel.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action, it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "Xin chào! I'm Cô Ba. Ask me in any language about our dishes, allergens and opening hours, or tell me what everyone in your group wants: I'll fill the order and split the bill.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings.
   */
  static DIALOGS = {
    "place_demo_order": {
      title: "Place this demo order?",
      sentence: "We will place this demo order for the dishes below. It is simulated: nothing is paid, cooked or delivered.",
      confirm: "Place the demo order",
      decline: "Don't order",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      // The runtime's chat shows one status line until the answer is complete. It gives
      // each piece of the answer to this hook, so the chat panel can show it being typed.
      booted.engine.onAnswerDelta = (piece) => ChatPanel.typed(piece);
      ChatPanel.chatReady();
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the visitor saved their own AI provider key.
   *
   * :return: True when the runtime has a real key.
   */
  static hasVisitorKey() {
    const engine = AssistantMount.engine;
    return !!engine && !!engine.byokKey && engine.byokKey !== "demo";
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   declines the call when this returns anything else.
   */
  static async consent(info) {
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action, such as items, total, name,
   * email and what undoing it would cost, from the page's own read-only operations, so
   * no rule is copied here. When the operation's own check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    if (action !== "place_demo_order") {
      return {};
    }
    // The same read-only check the order runs first, so the dialog shows what it would do.
    const check = App.page.checkOrder(args);
    if (!check.ok) {
      return {refusal: check.reason};
    }
    const lines = [];
    for (const line of check.lines) {
      const owner = line.person ? ` for ${line.person}` : "";
      lines.push(`${line.quantity} × ${line.name}${owner} (${line.lineTotal})`);
    }
    const shares = [];
    for (const share of check.split) {
      shares.push(`${share.person}: ${share.total}`);
    }
    return {
      "Dishes": lines.join(", "),
      "Food": check.subtotal,
      "Delivery fee": check.deliveryFee,
      "Total": check.total,
      "Who pays what": shares.join(", "),
      "Name": check.name,
      "Pickup or delivery": check.destination,
      "When": check.when,
      "Payment": "Cash on pickup or delivery",
    };
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  ChatPanel.start();
  NoKey.install({
    mount: "#nokey-mount",
    prime: new URL("./nokey-prime.json", import.meta.url).href,
    // The menu and the restaurant's facts do not change during a visit, so the model
    // reads them while the page loads. The order is left out: it changes.
    readAhead: async () => ({
      tool: "website_get_restaurant_state",
      note: "the menu and the restaurant's facts; the order is not included, so read the tool again for the order and its version",
      result: App.staticFacts(),
    }),
    // What changes, the order and the time, comes with each new message instead, with
    // the facts that answer it, so a small model finds them next to the question.
    contextNote: (message, language) => [App.page.orderNote(), App.factsFor(message, language)].filter(Boolean).join("\n"),
    // Questions the menu can answer exactly, such as which soups there are or which dish
    // is cheapest. The model repeats earlier lists for these.
    settle: (request) => Answers.settle(request),
    // Examples of good answers for small models, with names that are clearly examples.
    examples: [
      {
        visitor: "One cơm tấm sườn for An and 2 iced teas for Bình, please",
        answer: {
          plan: "add the dishes to the order, one entry per person",
          next: "website_add_to_cart",
          tool_calls: [{name: "website_add_to_cart", arguments: {items: [{id: "suon", quantity: 1, person: "An"}, {id: "tra-da", quantity: 2, person: "Bình"}]}}],
        },
        // What the model reads back, shortened, and the reply: added, not placed yet.
        result: [
          "status: succeeded",
          "result:",
          "  ok: true",
          "  placed: false",
          "  next: The order is not placed yet. To place it, the visitor gives their name and chooses pickup or delivery.",
          "  cart:",
          "    people:",
          "      - person: An; subtotal: 45.000 ₫",
          "      - person: Bình; subtotal: 6.000 ₫",
          "    subtotal: 51.000 ₫",
        ].join("\n"),
        reply: {
          plan: "say what was added; the order is not placed yet",
          next: "reply",
          language: "English",
          reply: "Added to your order:\n- An: 1 × Cơm tấm sườn\n- Bình: 2 × Trà đá\n\nSubtotal: 51.000 ₫. To place it, tell me your name and whether you want pickup or delivery.",
        },
      },
      {
        visitor: "Please deliver it under 2 km to 12 Lê Lợi, as soon as possible. I'm Mai.",
        note: "the visitor's order now (version 4): An pays 45.000 ₫ for 1 × Cơm tấm sườn. Subtotal 45.000 ₫ before any delivery fee. Vietnam time 11:20.",
        answer: {
          plan: "place the order for delivery, with the version from the page note",
          next: "website_place_demo_order",
          tool_calls: [{name: "website_place_demo_order", arguments: {customerName: "Mai", fulfillment: "delivery", deliveryZone: "near", address: "12 Lê Lợi", expectedVersion: 4}}],
        },
      },
      {
        visitor: "Quels plats sont sans sauce de poisson ?",
        answer: {
          plan: "answer from the list withoutFishSauce, already read",
          next: "reply",
          language: "French",
          reply: "Sans sauce de poisson :\n- Cơm tấm chay\n- Trứng ốp la\n- Trà đá\n- Cà phê sữa đá",
        },
      },
      {
        visitor: "Mỗi người trả bao nhiêu?",
        note: "the visitor's order now (version 2): An pays 45.000 ₫ for 1 × Cơm tấm sườn; Bình pays 6.000 ₫ for 2 × Trà đá. Subtotal 51.000 ₫ before any delivery fee. Vietnam time 11:25.",
        answer: {
          plan: "answer from the page note",
          next: "reply",
          language: "Vietnamese",
          reply: "- An: 45.000 ₫ (1 × Cơm tấm sườn)\n- Bình: 6.000 ₫ (2 × Trà đá)\n\nTổng: 51.000 ₫, chưa gồm phí giao hàng.",
        },
      },
    ],
  });
  // The suggestions ask the AI when it can answer; otherwise the page answers them.
  ChatPanel.isAiReady = () => NoKey.isReady() || AssistantMount.hasVisitorKey();
  NoKey.renderSettings(document.querySelector("#nokey-settings"));
  await AssistantMount.start();
}
