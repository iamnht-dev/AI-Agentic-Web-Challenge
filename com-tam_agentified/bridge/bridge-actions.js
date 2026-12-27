// The actions this site shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no
// restaurant page. So it reads the menu, hours and delivery rules from the modules under
// js/, without starting the page, and fetches the page's HTML for its facts. The read has
// the same name as the page's own action (site-actions.js), so the network's instructions
// fit both.
import { PageState } from "../js/page-state.js";
import { VietnamTime } from "../js/vietnam-time.js";
// Parsing a page needs the runtime's Trusted Types policy where the site turns them on.
import { trustedHtml } from "../runtime/trusted-types.js";

/**
 * Shares one read with any agent site that calls this site's network: the menu, Vietnam's
 * date and time, the opening hours, the delivery areas and the page's facts.
 *
 * A partner's agent calls it from the partner's page. The read runs here, in a hidden
 * frame on this site's origin. A partner has no order on this page, so the order actions
 * are left out: a partner's visitor orders on this site's own page.
 */
class BridgeActions {
  /**
   * The sites allowed to call this action. It returns only what the public page shows,
   * so every site may.
   */
  static CALLERS = ["*"];

  /**
   * The site's page, next to this folder.
   */
  static PAGE = new URL("../index.html", import.meta.url).href;

  /**
   * Register the shared read with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
  }

  /**
   * Describe the shared read.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      name: "get_restaurant_state",
      description: "Read the menu (ids, Vietnamese and English names, prices, dietary labels, spicy, allergens), Vietnam's date and time, the opening hours, delivery areas and fees, and the page's facts (kitchen, group orders, payment, address, phone). Changes nothing. Call it before answering about any of these.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.readState,
    };
  }

  /**
   * Read the menu, the clock and the rules, and the facts from the page's HTML.
   *
   * :return: A promise of the public state.
   */
  static async readState() {
    const page = await BridgeActions.readPage(BridgeActions.PAGE);
    const calendar = VietnamTime.calendar();
    return {
      vietnamNow: calendar.today,
      hours: PageState.hoursState(calendar.today),
      menu: PageState.menuState(),
      delivery: PageState.deliveryState(),
      pageFacts: PageState.factsIn(page),
      orderOnPage: BridgeActions.PAGE,
    };
  }

  /**
   * Fetch the site's page and parse it, so its facts can be read as on the page.
   *
   * :param url: The page's address.
   * :return: A promise of the parsed document, with links resolved against the page.
   * :raises Error: When there is no DOMParser, or the page cannot be read.
   */
  static async readPage(url) {
    // Check first: Node has fetch but no DOMParser, so a test never sends a real request.
    if (typeof DOMParser === "undefined") {
      throw new Error("Reading the site's page needs a browser.");
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`The site's page answered ${response.status}.`);
    }
    const page = new DOMParser().parseFromString(trustedHtml(await response.text()), "text/html");
    const base = page.createElement("base");
    base.href = url;
    page.head.prepend(base);
    return page;
  }
}

export const registerActions = BridgeActions.registerActions;
