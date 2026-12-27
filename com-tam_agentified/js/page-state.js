import { Checks } from "./checks.js";
import { Prices } from "./prices.js";
import { RestaurantData } from "./restaurant-data.js";
import { VietnamTime } from "./vietnam-time.js";

/**
 * What the assistant reads about the restaurant: the state that get_restaurant_state
 * returns, and the facts that do not change during a visit, which NoKey reads ahead while
 * the page loads. Each is plain JSON, with prices and times as the page shows them.
 *
 * The menu is one record per item, with the item's own fields. It holds no lists made
 * for particular questions: whoever reads the menu filters the records.
 */
export class PageState {
  /**
   * Read the page's data and state: Vietnam's date and time, the opening hours, the
   * menu, delivery areas, the page-only facts, the cart with its version and each
   * person's subtotal, and the latest demo order in this tab.
   *
   * :param cart: The page's Cart.
   * :param latestOrder: The latest demo order placed in this tab, or null.
   * :param doc: The page's document, which holds the page-only facts.
   * :return: The state as plain JSON, with copies rather than live objects.
   */
  static getState(cart, latestOrder, doc) {
    const calendar = VietnamTime.calendar();
    return {
      vietnamNow: calendar.today,
      tomorrow: {
        date: calendar.tomorrow.date,
        day: calendar.tomorrow.day,
      },
      hours: PageState.hoursState(calendar.today),
      menu: PageState.menuState(),
      delivery: PageState.deliveryState(),
      pageFacts: PageState.factsIn(doc),
      cart: cart.state(),
      latestOrder: latestOrder === null ? null : JSON.parse(JSON.stringify(latestOrder)),
    };
  }

  /**
   * Read the facts that do not change during a visit: the menu, the opening hours, the
   * delivery areas and the page's facts. Unlike getState(), it leaves out the clock and
   * the order, which change.
   *
   * :param doc: The page's document, which holds the page-only facts.
   * :return: The facts as plain JSON.
   */
  static staticFacts(doc) {
    return {
      about: "The menu and the restaurant's facts. They do not change during a visit. The visitor's order is not here: each visitor message comes with a note of the current order.",
      hours: {
        open: VietnamTime.clock(RestaurantData.OPEN),
        lastPickupOrDelivery: VietnamTime.clock(RestaurantData.LAST_ORDER),
        prepMinutes: RestaurantData.PREP_MINUTES,
      },
      menu: PageState.menuState(),
      delivery: PageState.deliveryState(),
      pageFacts: PageState.factsIn(doc),
    };
  }

  /**
   * Describe the opening hours and whether an order now can be ready today.
   *
   * :param today: Vietnam's date and time, from VietnamTime.vietnamTime().
   * :return: The hours and whether "as soon as possible" works now.
   */
  static hoursState(today) {
    return {
      open: VietnamTime.clock(RestaurantData.OPEN),
      lastPickupOrDelivery: VietnamTime.clock(RestaurantData.LAST_ORDER),
      prepMinutes: RestaurantData.PREP_MINUTES,
      asSoonAsPossibleNow: VietnamTime.asapWorks(today.minutes),
      earliestTimeToday: VietnamTime.earliestToday(today.minutes),
    };
  }

  /**
   * Describe the menu: one record per item with the item's fields, its menu section
   * among them, and its price as the page shows it.
   *
   * :return: One record per menu item, in menu order.
   */
  static menuState() {
    const menu = [];
    for (const item of RestaurantData.MENU) {
      menu.push({
        id: item.id,
        name: item.name,
        english: item.english,
        price: Prices.money(item.price),
        category: item.category,
        description: item.description,
        dietary: item.dietary,
        spicy: item.spicy,
        allergens: item.allergens,
      });
    }
    return menu;
  }

  /**
   * Describe the delivery areas and the free-delivery threshold.
   *
   * :return: The areas by id with label and fee, and the threshold.
   */
  static deliveryState() {
    const zones = {};
    for (const [id, zone] of Object.entries(RestaurantData.DELIVERY_ZONES)) {
      zones[id] = {
        label: zone.label,
        fee: Prices.money(zone.fee),
      };
    }
    return {
      zones: zones,
      freeFrom: Prices.money(RestaurantData.FREE_DELIVERY_FROM),
    };
  }

  /**
   * Read the page's facts from a document of the page.
   *
   * :param doc: The page's document.
   * :return: The facts by topic, each with its text and links.
   */
  static factsIn(doc) {
    const facts = {};
    for (const [topic, id] of Object.entries(RestaurantData.FACTS)) {
      const element = doc.querySelector(`#${id}`);
      facts[topic] = element ? PageState.fact(element) : null;
    }
    return facts;
  }

  /**
   * Read one page element's text and the address of each link in it.
   *
   * :param element: The element.
   * :return: The text and the links.
   */
  static fact(element) {
    const links = [];
    for (const link of element.querySelectorAll("a")) {
      links.push({
        text: Checks.plain(link.textContent),
        href: link.href,
      });
    }
    return {
      text: Checks.plain(element.textContent),
      links: links,
    };
  }
}
