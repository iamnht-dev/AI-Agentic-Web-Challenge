// Cơm Tấm Cô Ba's page: the menu, the group cart, the checkout form and the demo order.
// The page's own buttons and form call the methods on App.page, and so can any other
// script that loads this module, so every caller follows one set of rules.

/**
 * Runs the Cơm Tấm Cô Ba page and keeps its state in page memory.
 *
 * One instance, App.page, exists per page. Its operations check their whole input first,
 * refuse by returning {ok: false, reason, field} and change nothing then. Focus moves and
 * form resets stay in the page's own handlers.
 *
 * The restaurant is in Vietnam, so opening hours and "today" use Vietnam time
 * (Asia/Ho_Chi_Minh), whatever the visitor's own time zone is.
 */
export class App {
  /**
   * The menu. Prices are whole Vietnamese đồng.
   */
  static MENU = [
    {
      id: "suon",
      name: "Cơm tấm sườn",
      english: "Broken rice with grilled pork chop",
      category: "rice",
      price: 45000,
      description: "Charcoal-grilled pork chop, pickled vegetables, scallion oil and fish sauce dressing.",
      dietary: "Contains pork",
      spicy: false,
      allergens: "Fish (fish sauce)",
    },
    {
      id: "suon-bi-cha",
      name: "Cơm tấm sườn bì chả",
      english: "Pork chop, shredded pork skin and steamed egg meatloaf",
      category: "rice",
      price: 60000,
      description: "The full plate: grilled pork chop, bì (shredded pork skin with toasted rice powder) and chả trứng (steamed egg and pork meatloaf).",
      dietary: "Contains pork",
      spicy: false,
      allergens: "Egg, fish (fish sauce)",
    },
    {
      id: "suon-sa-ot",
      name: "Cơm tấm sườn sả ớt",
      english: "Lemongrass chili pork chop",
      category: "rice",
      price: 50000,
      description: "Pork chop marinated in lemongrass and fresh chili, grilled over charcoal.",
      dietary: "Contains pork",
      spicy: true,
      allergens: "Fish (fish sauce)",
    },
    {
      id: "ga-nuong",
      name: "Cơm tấm gà nướng",
      english: "Grilled chicken thigh",
      category: "rice",
      price: 50000,
      description: "Honey and garlic grilled chicken thigh with pickled vegetables.",
      dietary: "Contains chicken",
      spicy: false,
      allergens: "Fish (fish sauce)",
    },
    {
      id: "chay",
      name: "Cơm tấm chay",
      english: "Vegetarian broken rice plate",
      category: "rice",
      price: 40000,
      description: "Lemongrass tofu, braised king oyster mushroom and pickled vegetables, with soy sauce dressing instead of fish sauce.",
      dietary: "Vegan · No fish sauce",
      spicy: false,
      allergens: "Soy",
    },
    {
      id: "trung-op-la",
      name: "Trứng ốp la",
      english: "Fried egg, an add-on to a plate",
      category: "side",
      price: 8000,
      description: "One sunny-side-up egg to add to any plate.",
      dietary: "Vegetarian",
      spicy: false,
      allergens: "Egg",
    },
    {
      id: "canh-kho-qua",
      name: "Canh khổ qua",
      english: "Stuffed bitter melon soup",
      category: "side",
      price: 20000,
      description: "Bitter melon stuffed with pork, in a clear broth.",
      dietary: "Contains pork",
      spicy: false,
      allergens: "Fish (fish sauce)",
    },
    {
      id: "tra-da",
      name: "Trà đá",
      english: "Iced tea",
      category: "drink",
      price: 3000,
      description: "Unsweetened iced jasmine tea.",
      dietary: "Vegan",
      spicy: false,
      allergens: "None",
    },
    {
      id: "ca-phe-sua-da",
      name: "Cà phê sữa đá",
      english: "Iced coffee with condensed milk",
      category: "drink",
      price: 20000,
      description: "Strong drip coffee with sweetened condensed milk over ice.",
      dietary: "Vegetarian",
      spicy: false,
      allergens: "Milk",
    },
  ];

  /**
   * Menu sections, in page order.
   */
  static CATEGORIES = {
    rice: "Broken rice plates",
    side: "Sides and soup",
    drink: "Drinks",
  };

  /**
   * Delivery areas and their fees in đồng. The visitor picks one; the site never guesses
   * a distance.
   */
  static DELIVERY_ZONES = {
    near: {
      label: "Under 2 km",
      fee: 10000,
    },
    far: {
      label: "2 to 4 km",
      fee: 20000,
    },
  };

  /**
   * Delivery is free from this subtotal, in đồng.
   */
  static FREE_DELIVERY_FROM = 300000;

  /**
   * Opening hours in Vietnam time, as minutes after midnight. The kitchen is open every
   * day. The last pickup or delivery time is LAST_ORDER.
   */
  static OPEN = 6 * 60;
  static LAST_ORDER = 20 * 60 + 30;
  static CLOSE = 21 * 60;

  /**
   * Minutes the kitchen needs before an order is ready.
   */
  static PREP_MINUTES = 20;

  /**
   * The time zone the restaurant runs on.
   */
  static TIME_ZONE = "Asia/Ho_Chi_Minh";

  /**
   * A pickup or delivery time, as the page's time field gives it: HH:MM, 24-hour clock.
   */
  static TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * The longest name for one person in a group order.
   */
  static PERSON_MAX = 30;

  /**
   * The most of one item on one person's line.
   */
  static QUANTITY_MAX = 50;

  /**
   * Facts that only the page's HTML holds, by topic, with the id of the element that
   * holds each one.
   */
  static FACTS = {
    demo: "demo-note",
    prices: "price-note",
    kitchen: "kitchen-note",
    groupOrders: "group-note",
    delivery: "delivery-note",
    payment: "payment-note",
    addressAndPhone: "visit-note",
    openingHours: "opening-hours",
  };

  /**
   * The page object the page and its scripts share. Set once below.
   */
  static page = null;

  /**
   * A fixed clock for tests, as an ISO date-time such as "2026-12-26T18:30:00+07:00",
   * or null for the real clock.
   */
  static fixedNow = null;

  /**
   * Find the page's elements and start with an empty cart.
   */
  constructor() {
    // Cart lines in the order they were first added: {id, person, quantity}.
    // person is "" when the line is for nobody in particular.
    this.lines = [];
    // Goes up on every cart change, so an order never uses a cart the visitor did not see.
    this.version = 0;
    this.latestOrder = null;
    this.form = document.querySelector("#checkout-form");
    this.nameField = document.querySelector("#customer-name");
    this.fulfillment = document.querySelector("#fulfillment");
    this.zoneField = document.querySelector("#delivery-zone");
    this.address = document.querySelector("#address");
    this.dayField = document.querySelector("#order-day");
    this.timeField = document.querySelector("#order-time");
    this.personField = document.querySelector("#person-name");
    this.cartList = document.querySelector("#cart-items");
    this.confirmation = document.querySelector("#confirmation");
  }

  // ----- Small helpers -------------------------------------------------------------

  /**
   * Return the current time, or the fixed test clock when one is set.
   *
   * :return: The current date and time.
   */
  static now() {
    return App.fixedNow === null ? new Date() : new Date(App.fixedNow);
  }

  /**
   * Format whole đồng as the page shows them, such as "45.000 ₫".
   *
   * :param dong: The amount in đồng.
   * :return: The formatted amount.
   */
  static money(dong) {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
    }).format(dong);
  }

  /**
   * Find a menu item by id.
   *
   * :param id: The menu id.
   * :return: The menu item, or null when no item has that id.
   */
  static findItem(id) {
    for (const item of App.MENU) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  /**
   * Build a refusal: nothing changed, and the reason says what to fix.
   *
   * :param reason: The message for the visitor.
   * :param field: The input the message is about.
   * :return: The refusal.
   */
  static refusal(reason, field) {
    return {
      ok: false,
      reason: reason,
      field: field,
    };
  }

  /**
   * Collapse the white space in text, as a reader sees it.
   *
   * :param text: The text.
   * :return: The text on one line, trimmed.
   */
  static plain(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * Clean a person's name for a group order line.
   *
   * :param person: The name as given, or undefined for nobody in particular.
   * :return: The trimmed name, "" for nobody in particular, or null when it is too long
   *   or not text.
   */
  static cleanPerson(person) {
    if (person === undefined || person === null) {
      return "";
    }
    if (typeof person !== "string") {
      return null;
    }
    const name = App.plain(person);
    if (name.length > App.PERSON_MAX) {
      return null;
    }
    return name;
  }

  /**
   * Turn HH:MM into minutes after midnight.
   *
   * :param time: A time that matches App.TIME.
   * :return: The minutes.
   */
  static minutes(time) {
    const [hours, minutes] = time.split(":");
    return Number(hours) * 60 + Number(minutes);
  }

  /**
   * Turn minutes after midnight into HH:MM.
   *
   * :param total: The minutes.
   * :return: The time as HH:MM.
   */
  static clock(total) {
    const hours = String(Math.floor(total / 60)).padStart(2, "0");
    const minutes = String(total % 60).padStart(2, "0");
    return `${hours}:${minutes}`;
  }

  /**
   * Describe a moment in Vietnam time.
   *
   * :param date: The moment.
   * :return: The date as YYYY-MM-DD, a readable day, the time as HH:MM and the minutes
   *   after midnight.
   */
  static vietnamTime(date) {
    const parts = {};
    const format = new Intl.DateTimeFormat("en-GB", {
      timeZone: App.TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    for (const part of format.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const time = `${parts.hour}:${parts.minute}`;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      day: new Intl.DateTimeFormat("en-US", {
        timeZone: App.TIME_ZONE,
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(date),
      time: time,
      minutes: App.minutes(time),
    };
  }

  /**
   * Describe today and tomorrow in Vietnam time, worked out from the clock each time,
   * since the page may stay open past midnight.
   *
   * :return: today and tomorrow, each as vietnamTime() gives it.
   */
  static calendar() {
    const now = App.now();
    const later = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return {
      today: App.vietnamTime(now),
      tomorrow: App.vietnamTime(later),
    };
  }

  /**
   * Create an element with optional text and class. textContent keeps visitor input as data.
   *
   * :param tag: The tag name.
   * :param text: The text, or undefined for none.
   * :param className: The class, or undefined for none.
   * :return: The new element.
   */
  static element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  /**
   * Create a button with an accessible label.
   *
   * :param text: The visible text.
   * :param label: The aria-label.
   * :param handler: The click handler.
   * :return: The new button.
   */
  static button(text, label, handler) {
    const node = App.element("button", text);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.addEventListener("click", handler);
    return node;
  }

  // ----- Page wiring ---------------------------------------------------------------

  /**
   * Connect the form and render the menu and the empty cart.
   */
  start() {
    this.form.addEventListener("input", this.clearMessage.bind(this));
    this.fulfillment.addEventListener("change", this.updateFulfillment.bind(this));
    this.form.addEventListener("submit", this.onSubmit.bind(this));
    this.renderMenu();
    this.renderCart();
    this.updateFulfillment();
  }

  /**
   * List the menu ids, for schemas and checks.
   *
   * :return: The ids in menu order.
   */
  catalogIds() {
    const ids = [];
    for (const item of App.MENU) {
      ids.push(item.id);
    }
    return ids;
  }

  /**
   * Render the menu by section, each item with its own Add button. The Add button puts
   * the item on the line of the person named in the "Who is this for?" field.
   */
  renderMenu() {
    const list = document.querySelector("#menu-items");
    for (const [category, title] of Object.entries(App.CATEGORIES)) {
      const section = App.element("div", undefined, "menu-section");
      section.append(App.element("h3", title, "menu-section-title"));
      for (const item of App.MENU) {
        if (item.category !== category) {
          continue;
        }
        // The picture comes from the stylesheet, by dish and section.
        const article = App.element("article", undefined, `menu-item cat-${item.category} item-${item.id}`);
        const art = App.element("div", undefined, "item-art");
        art.setAttribute("aria-hidden", "true");
        article.append(art);
        const heading = App.element("div", undefined, "item-heading");
        const names = App.element("div", undefined, "item-names");
        names.append(App.element("h4", item.name), App.element("p", item.english, "item-english"));
        heading.append(names, App.element("strong", App.money(item.price)));
        const tags = App.element("div", undefined, "item-tags");
        tags.append(App.element("span", item.dietary, "tag"));
        if (item.spicy) {
          tags.append(App.element("span", "Spicy", "tag tag-spicy"));
        }
        const actions = App.element("div", undefined, "item-actions");
        actions.append(App.element("span", `Allergens: ${item.allergens}`, "allergens"),
          App.button("Add", `Add ${item.name} to the order`, this.addFromButton.bind(this, item.id)));
        const body = App.element("div", undefined, "item-body");
        body.append(heading, App.element("p", item.description, "item-description"), tags, actions);
        article.append(body);
        section.append(article);
      }
      list.append(section);
    }
  }

  // ----- Cart ----------------------------------------------------------------------

  /**
   * Find the index of a cart line.
   *
   * :param id: The menu id.
   * :param person: The cleaned person name.
   * :return: The index, or -1 when the cart has no such line.
   */
  lineIndex(id, person) {
    for (let index = 0; index < this.lines.length; index += 1) {
      if (this.lines[index].id === id && this.lines[index].person === person) {
        return index;
      }
    }
    return -1;
  }

  /**
   * Read how many of an item a person has in the cart.
   *
   * :param id: The menu id.
   * :param person: The cleaned person name.
   * :return: The quantity, 0 when there is none.
   */
  quantityOf(id, person) {
    const index = this.lineIndex(id, person);
    return index === -1 ? 0 : this.lines[index].quantity;
  }

  /**
   * Add up the cart.
   *
   * :return: The subtotal in đồng.
   */
  subtotal() {
    let total = 0;
    for (const line of this.lines) {
      total += App.findItem(line.id).price * line.quantity;
    }
    return total;
  }

  /**
   * List the people in the cart, in the order they first appear.
   *
   * :return: The cleaned names; "" stands for lines for nobody in particular.
   */
  people() {
    const names = [];
    for (const line of this.lines) {
      if (!names.includes(line.person)) {
        names.push(line.person);
      }
    }
    return names;
  }

  /**
   * Check cart lines without changing anything.
   *
   * :param lines: A list of {id, person, quantity}; person is optional.
   * :return: {ok: true, lines} with cleaned names, or a refusal.
   */
  static checkLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return App.refusal("Name at least one dish or drink.", "items");
    }
    const seen = new Set();
    const clean = [];
    for (const line of lines) {
      if (!line || App.findItem(line.id) === null) {
        return App.refusal(`The menu has no item with the id "${line ? line.id : ""}".`, "id");
      }
      const person = App.cleanPerson(line.person);
      if (person === null) {
        return App.refusal(`Give each person's name as text of at most ${App.PERSON_MAX} characters.`, "person");
      }
      const key = `${line.id}\u0000${person}`;
      if (seen.has(key)) {
        return App.refusal("List each item only once per person.", "id");
      }
      seen.add(key);
      if (!Number.isInteger(line.quantity) || line.quantity < 0 || line.quantity > App.QUANTITY_MAX) {
        return App.refusal(`Give each quantity as a whole number from 0 to ${App.QUANTITY_MAX}.`, "quantity");
      }
      clean.push({
        id: line.id,
        person: person,
        quantity: line.quantity,
      });
    }
    return {
      ok: true,
      lines: clean,
    };
  }

  /**
   * Set the exact quantity of each listed item for each listed person. 0 removes the
   * line, and lines not listed stay as they are. Every line is checked first.
   *
   * :param lines: A list of {id, person, quantity}; leave person out for nobody in
   *   particular.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  setQuantities(lines) {
    const checked = App.checkLines(lines);
    if (!checked.ok) {
      return checked;
    }
    const messages = [];
    for (const line of checked.lines) {
      const index = this.lineIndex(line.id, line.person);
      if (line.quantity === 0) {
        if (index !== -1) {
          this.lines.splice(index, 1);
        }
      } else if (index === -1) {
        this.lines.push(line);
      } else {
        this.lines[index].quantity = line.quantity;
      }
      const owner = line.person ? ` for ${line.person}` : "";
      messages.push(`${App.findItem(line.id).name}${owner}: ${line.quantity}.`);
    }
    this.version += 1;
    this.renderCart();
    document.querySelector("#cart-status").textContent =
      `${messages.join(" ")} Subtotal ${App.money(this.subtotal())}.`;
    // Small models read a changed order as a placed one; this says it is not.
    return {
      ok: true,
      placed: false,
      next: "The order is not placed yet. To place it, the visitor gives their name and chooses pickup or delivery.",
      cart: this.cartState(),
    };
  }

  /**
   * Add a quantity of one item to a person's line, keeping the rest of the cart.
   *
   * :param id: The menu id.
   * :param quantity: How many to add, 1 or more.
   * :param person: Who it is for, or undefined for nobody in particular.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  addItem(id, quantity, person) {
    if (App.findItem(id) === null) {
      return App.refusal(`The menu has no item with the id "${id}".`, "id");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return App.refusal("Add at least one, as a whole number.", "quantity");
    }
    const name = App.cleanPerson(person);
    if (name === null) {
      return App.refusal(`Give the person's name as text of at most ${App.PERSON_MAX} characters.`, "person");
    }
    return this.setQuantities([
      {
        id: id,
        person: name,
        quantity: this.quantityOf(id, name) + quantity,
      },
    ]);
  }

  /**
   * Add several items at once, each for a person, keeping the rest of the cart. A whole
   * group's order goes in with one call. Every line is checked before any changes, and
   * lines for the same item and person add up.
   *
   * :param items: A list of {id, quantity, person}; person is optional.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  addItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return App.refusal("Name at least one dish or drink.", "items");
    }
    const totals = new Map();
    for (const item of items) {
      if (!item || App.findItem(item.id) === null) {
        return App.refusal(`The menu has no item with the id "${item ? item.id : ""}".`, "id");
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        return App.refusal("Add at least one of each item, as a whole number.", "quantity");
      }
      const person = App.cleanPerson(item.person);
      if (person === null) {
        return App.refusal(`Give each person's name as text of at most ${App.PERSON_MAX} characters.`, "person");
      }
      const key = `${item.id}\u0000${person}`;
      const line = totals.get(key) || {
        id: item.id,
        person: person,
        quantity: this.quantityOf(item.id, person),
      };
      line.quantity += item.quantity;
      totals.set(key, line);
    }
    return this.setQuantities(Array.from(totals.values()));
  }

  /**
   * Handle a menu Add button: add one for the person in the "Who is this for?" field.
   *
   * :param id: The menu id.
   */
  addFromButton(id) {
    const result = this.addItem(id, 1, this.personField.value);
    if (!result.ok) {
      document.querySelector("#cart-status").textContent = result.reason;
    }
  }

  /**
   * Handle a cart line's − or + button, keeping keyboard focus in the cart.
   *
   * :param id: The menu id.
   * :param person: The cleaned person name.
   * :param change: The step, such as 1 or -1.
   */
  stepFromButton(id, person, change) {
    const label = this.focusedCartLabel();
    this.setQuantities([
      {
        id: id,
        person: person,
        quantity: Math.min(App.QUANTITY_MAX, Math.max(0, this.quantityOf(id, person) + change)),
      },
    ]);
    this.restoreCartFocus(label);
  }

  /**
   * Read the label of the cart button that has focus, before the cart is rebuilt.
   *
   * :return: The button's aria-label, or null when focus is not in the cart.
   */
  focusedCartLabel() {
    const active = document.activeElement;
    if (active && this.cartList.contains(active)) {
      return active.getAttribute("aria-label");
    }
    return null;
  }

  /**
   * Put focus back on the rebuilt button with the same label, or on the name field when
   * that line is gone.
   *
   * :param label: The label from focusedCartLabel(), or null to do nothing.
   */
  restoreCartFocus(label) {
    if (!label) {
      return;
    }
    let next = null;
    for (const node of this.cartList.querySelectorAll("button")) {
      if (next === null && node.getAttribute("aria-label") === label) {
        next = node;
      }
    }
    (next || this.nameField).focus();
  }

  /**
   * Rebuild the cart, grouped by person, with each person's subtotal. It moves no focus.
   */
  renderCart() {
    this.cartList.replaceChildren();
    for (const person of this.people()) {
      const group = App.element("li", undefined, "cart-person");
      const title = App.element("div", undefined, "cart-person-title");
      let personTotal = 0;
      const rows = App.element("ul", undefined, "cart-lines");
      for (const line of this.lines) {
        if (line.person !== person) {
          continue;
        }
        const item = App.findItem(line.id);
        personTotal += item.price * line.quantity;
        const owner = person ? ` for ${person}` : "";
        const row = App.element("li");
        const text = App.element("div", undefined, "cart-line");
        text.append(App.element("span", item.name), App.element("span", App.money(item.price * line.quantity)));
        const controls = App.element("div", undefined, "quantity-controls");
        controls.append(
          App.button("−", `One less ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, -1)),
          App.element("span", String(line.quantity), "quantity"),
          App.button("+", `One more ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, 1)),
          App.button("Remove", `Remove ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, -App.QUANTITY_MAX)));
        row.append(text, controls);
        rows.append(row);
      }
      title.append(App.element("strong", person || "No name"), App.element("span", App.money(personTotal)));
      group.append(title, rows);
      this.cartList.append(group);
    }
    document.querySelector("#empty-cart").hidden = this.lines.length > 0;
    document.querySelector("#cart-total").textContent = App.money(this.subtotal());
    document.querySelector("#place-order").disabled = this.lines.length === 0;
  }

  /**
   * Show the delivery fields only for delivery, and require them then.
   */
  updateFulfillment() {
    const delivery = this.fulfillment.value === "delivery";
    document.querySelector("#delivery-fields").hidden = !delivery;
    this.address.disabled = !delivery;
    this.address.required = delivery;
    this.zoneField.disabled = !delivery;
  }

  // ----- State for readers ---------------------------------------------------------

  /**
   * Read the page's data and state: Vietnam's date and time, the opening hours, the
   * menu, delivery areas, the page-only facts, the cart with its version and each
   * person's subtotal, and the latest demo order in this tab.
   *
   * :return: The state as plain JSON, with copies rather than live objects.
   */
  getState() {
    const calendar = App.calendar();
    return {
      vietnamNow: calendar.today,
      tomorrow: {
        date: calendar.tomorrow.date,
        day: calendar.tomorrow.day,
      },
      hours: App.hoursState(calendar.today),
      menu: App.menuState(),
      dishLists: App.menuLists(),
      delivery: App.deliveryState(),
      pageFacts: App.factsIn(document),
      cart: this.cartState(),
      latestOrder: this.latestOrder === null ? null : JSON.parse(JSON.stringify(this.latestOrder)),
    };
  }

  /**
   * Read the facts that do not change during a visit: the menu, the opening hours, the
   * delivery areas and the page's facts. Unlike getState(), it leaves out the clock and
   * the order, which change.
   *
   * :return: The facts as plain JSON.
   */
  static staticFacts() {
    return {
      about: "The menu and the restaurant's facts. They do not change during a visit. The visitor's order is not here: each visitor message comes with a note of the current order.",
      dishLists: App.menuLists(),
      hours: {
        open: App.clock(App.OPEN),
        lastPickupOrDelivery: App.clock(App.LAST_ORDER),
        prepMinutes: App.PREP_MINUTES,
      },
      menu: App.menuState(),
      delivery: App.deliveryState(),
      pageFacts: App.factsIn(document),
    };
  }

  /**
   * Describe the opening hours and whether an order now can be ready today.
   *
   * :param today: Vietnam's date and time, from vietnamTime().
   * :return: The hours and whether "as soon as possible" works now.
   */
  static hoursState(today) {
    return {
      open: App.clock(App.OPEN),
      lastPickupOrDelivery: App.clock(App.LAST_ORDER),
      prepMinutes: App.PREP_MINUTES,
      asSoonAsPossibleNow: App.asapWorks(today.minutes),
      earliestTimeToday: App.earliestToday(today.minutes),
    };
  }

  /**
   * Tell whether an order placed at this time can be ready today.
   *
   * :param minutes: Vietnam time now, in minutes after midnight.
   * :return: True when the kitchen is open and the order can be ready by the last time.
   */
  static asapWorks(minutes) {
    return minutes >= App.OPEN && minutes + App.PREP_MINUTES <= App.LAST_ORDER;
  }

  /**
   * Work out the earliest pickup or delivery time today.
   *
   * :param minutes: Vietnam time now, in minutes after midnight.
   * :return: HH:MM, or null when no time is left today.
   */
  static earliestToday(minutes) {
    const earliest = Math.max(App.OPEN, minutes + App.PREP_MINUTES);
    return earliest <= App.LAST_ORDER ? App.clock(earliest) : null;
  }

  /**
   * Describe the menu with prices as the page shows them.
   *
   * :return: One entry per menu item.
   */
  static menuState() {
    const menu = [];
    for (const item of App.MENU) {
      menu.push({
        id: item.id,
        name: item.name,
        english: item.english,
        price: App.money(item.price),
        description: item.description,
        dietary: item.dietary,
        spicy: item.spicy,
        allergens: item.allergens,
      });
    }
    return menu;
  }

  /**
   * Group the dishes by the questions visitors ask most, so a model copies a list
   * instead of filtering flags. Small models get negations such as "not spicy" wrong.
   *
   * :param glossed: True to add each dish's English name after its Vietnamese one.
   * :return: Lists of dish names.
   */
  static menuLists(glossed = true) {
    const names = (test) => App.MENU.filter(test).map((item) => (glossed ? `${item.name} (${item.english})` : item.name));
    // Each name says what it holds in Vietnamese too, so a small model matches a
    // question such as "Món nào không cay?" to the right list.
    return {
      "spicy (cay)": names((item) => item.spicy),
      "notSpicy (không cay)": names((item) => !item.spicy),
      "vegan (thuần chay)": names((item) => /vegan/i.test(item.dietary)),
      "vegetarianOrVegan (chay)": names((item) => /vegetarian|vegan/i.test(item.dietary)),
      "vegetarianPlates (đĩa cơm chay)": names((item) => item.category === "rice" && /vegetarian|vegan/i.test(item.dietary)),
      "withMeat (có thịt)": names((item) => /contains/i.test(item.dietary)),
      "withFishSauce (có nước mắm)": names((item) => /fish/i.test(item.allergens)),
      "withoutFishSauce (không nước mắm)": names((item) => !/fish/i.test(item.allergens)),
      "withEgg (có trứng)": names((item) => /egg/i.test(item.allergens)),
      "withMilk (có sữa)": names((item) => /milk/i.test(item.allergens)),
    };
  }

  /**
   * Words that show what a visitor asks about, and the facts that answer it: lists from
   * menuLists(), page facts from FACTS, or each dish's allergens. The words cover the
   * languages visitors use most. A question in another language still has the facts
   * the model read at the start of the chat.
   * Words for the restaurant's address are left out on purpose: a visitor who gives
   * their own address to deliver to would get the restaurant's next to it.
   */
  static TOPICS = [
    {
      lists: ["spicy (cay)", "notSpicy (không cay)"],
      words: ["spicy", "spice", "spices", "chili", "chilli", "chilies", "chillies", "cay", "ớt", "épicé", "épicée", "épicés", "épicées", "piquant", "piquante", "piquants", "piquantes", "pimenté", "pimentée", "piment", "picante", "picantes", "picoso", "chile", "scharf", "scharfe", "scharfes", "piccante", "piccanti", "apimentado", "pedas", "辛", "スパイシー", "맵", "매운", "매워", "辣", "เผ็ด"],
    },
    {
      lists: ["vegan (thuần chay)", "vegetarianOrVegan (chay)", "vegetarianPlates (đĩa cơm chay)"],
      words: ["vegetarian", "vegetarians", "vegan", "vegans", "veggie", "plant-based", "plant based", "meatless", "meat-free", "chay", "végétarien", "végétarienne", "végétariens", "végétariennes", "végétalien", "végétalienne", "végétaliens", "végan", "végane", "végans", "vegetariano", "vegetariana", "vegetarianos", "vegetarianas", "vegetariani", "vegetariane", "vegano", "vegana", "veganos", "veganas", "vegani", "vegetarisch", "vegetarische", "vegetarisches", "vegetarier", "veganer", "vegane", "veganes", "veganisch", "ベジタリアン", "ヴィーガン", "ビーガン", "菜食", "精進", "채식", "비건", "베지테리언", "素食", "吃素", "全素", "蔬食", "มังสวิรัติ", "วีแกน"],
    },
    {
      lists: ["withMeat (có thịt)"],
      words: ["meat", "pork", "chicken", "beef", "halal", "thịt", "heo", "lợn", "gà", "bò", "viande", "viandes", "porc", "poulet", "bœuf", "boeuf", "carne", "carnes", "cerdo", "pollo", "fleisch", "schwein", "schweinefleisch", "hähnchen", "huhn", "rind", "rindfleisch", "maiale", "manzo", "porco", "frango", "daging", "babi", "ayam", "sapi", "肉", "豚", "鶏", "ポーク", "チキン", "ビーフ", "ハラール", "고기", "돼지", "닭", "할랄", "猪", "鸡", "清真", "เนื้อ", "หมู", "ไก่", "ฮาลาล"],
    },
    {
      lists: ["withFishSauce (có nước mắm)", "withoutFishSauce (không nước mắm)"],
      words: ["fish", "fish sauce", "seafood", "shellfish", "shrimp", "prawn", "prawns", "nước mắm", "mắm", "cá", "hải sản", "tôm", "poisson", "poissons", "fruits de mer", "crevette", "crevettes", "nuoc mam", "nuoc-mam", "nuoc-mâm", "pescado", "pescados", "pez", "mariscos", "marisco", "gambas", "camarón", "camarones", "fisch", "fische", "fischsauce", "meeresfrüchte", "garnelen", "pesce", "frutti di mare", "gamberi", "peixe", "frutos do mar", "camarão", "ikan", "kecap ikan", "udang", "魚", "ナンプラー", "ヌクマム", "シーフード", "海鮮", "エビ", "えび", "海老", "생선", "액젓", "피시소스", "해산물", "새우", "鱼", "鱼露", "海鲜", "虾", "ปลา", "น้ำปลา", "อาหารทะเล", "กุ้ง"],
    },
    {
      lists: ["withEgg (có trứng)"],
      words: ["egg", "eggs", "trứng", "œuf", "œufs", "oeuf", "oeufs", "huevo", "huevos", "ei", "eier", "uovo", "uova", "ovo", "ovos", "telur", "卵", "たまご", "タマゴ", "玉子", "계란", "달걀", "蛋", "ไข่"],
    },
    {
      lists: ["withMilk (có sữa)"],
      words: ["milk", "dairy", "lactose", "sữa", "lait", "laitier", "laitiers", "laitière", "leche", "lácteo", "lácteos", "lactosa", "milch", "laktose", "milchprodukte", "latte", "latticini", "lattosio", "leite", "laticínios", "susu", "laktosa", "牛乳", "ミルク", "乳製品", "乳糖", "우유", "유제품", "유당", "牛奶", "奶", "乳制品", "นม", "แลคโตส"],
    },
    {
      allergens: true,
      pageFacts: ["kitchen"],
      words: ["allergy", "allergies", "allergic", "allergen", "allergens", "intolerance", "intolerant", "gluten", "peanut", "peanuts", "nut", "nuts", "soy", "soya", "dị ứng", "đậu phộng", "đậu nành", "allergie", "allergique", "allergène", "allergènes", "arachide", "arachides", "cacahuète", "cacahuètes", "soja", "alergia", "alergias", "alérgico", "alérgica", "alérgeno", "alérgenos", "maní", "cacahuete", "allergien", "allergisch", "allergene", "erdnuss", "erdnüsse", "allergico", "allergica", "allergeni", "arachidi", "soia", "glutine", "amendoim", "glúten", "alergi", "kacang", "kedelai", "アレルギー", "ピーナッツ", "落花生", "大豆", "グルテン", "알레르기", "알러지", "땅콩", "대두", "글루텐", "过敏", "過敏", "花生", "麸质", "แพ้", "ถั่ว", "กลูเตน"],
    },
    {
      pageFacts: ["openingHours"],
      prepTime: true,
      words: ["hours", "hour", "open", "opening", "opens", "close", "closing", "closes", "closed", "time", "when", "today", "tonight", "giờ", "mấy giờ", "mở cửa", "đóng cửa", "hôm nay", "tối nay", "khi nào", "lúc nào", "heure", "heures", "horaire", "horaires", "ouvert", "ouverte", "ouverts", "ouvre", "ouvrez", "fermé", "fermée", "ferme", "fermez", "quand", "ce soir", "hora", "horas", "horario", "horarios", "abierto", "abierta", "abren", "abre", "cierran", "cierra", "cerrado", "cuándo", "hoy", "esta noche", "uhr", "öffnungszeiten", "geöffnet", "offen", "öffnet", "schließt", "geschlossen", "wann", "heute", "orari", "orario", "aperto", "aperta", "apre", "chiude", "chiuso", "quando", "oggi", "horário", "horários", "aberto", "fecha", "fechado", "hoje", "jam", "buka", "tutup", "kapan", "hari ini", "営業", "時間", "何時", "開店", "閉店", "今日", "いつ", "영업", "몇 시", "시간", "언제", "오늘", "营业", "營業", "几点", "幾點", "开门", "開門", "关门", "關門", "时间", "什么时候", "今天", "เวลา", "เปิด", "ปิด", "กี่โมง", "วันนี้"],
    },
    {
      pageFacts: ["payment"],
      words: ["payment", "payments", "pay by", "pay with", "pay in", "card", "cards", "credit card", "cash", "transfer", "discount", "coupon", "voucher", "promo", "thanh toán", "trả bằng", "tiền mặt", "chuyển khoản", "thẻ", "mã giảm giá", "giảm giá", "khuyến mãi", "momo", "zalopay", "vnpay", "paiement", "payer par", "payer avec", "payer en", "carte bancaire", "par carte", "espèces", "liquide", "virement", "réduction", "code promo", "remise", "pago", "pagos", "pagar con", "pagar en", "tarjeta", "efectivo", "transferencia", "descuento", "cupón", "zahlung", "bezahlen mit", "zahlen mit", "karte", "kreditkarte", "bargeld", "überweisung", "rabatt", "gutschein", "pagamento", "pagare con", "carta di credito", "contanti", "bonifico", "sconto", "pagar com", "cartão", "dinheiro", "transferência", "desconto", "cupom", "pembayaran", "bayar pakai", "bayar dengan", "tunai", "kartu", "diskon", "kupon", "支払", "現金", "カード", "クレジット", "振込", "割引", "クーポン", "결제", "지불", "현금", "카드", "계좌이체", "할인", "쿠폰", "付款", "支付", "现金", "刷卡", "信用卡", "转账", "折扣", "优惠", "ชำระ", "จ่ายด้วย", "เงินสด", "บัตร", "โอน", "ส่วนลด", "คูปอง"],
    },
    {
      pageFacts: ["delivery"],
      words: ["deliver", "delivers", "delivered", "delivery", "deliveries", "delivering", "ship", "shipped", "shipping", "distance", "km", "fee", "fees", "far", "giao", "giao hàng", "phí", "phí ship", "xa", "livraison", "livraisons", "livrer", "livrez", "livré", "livrée", "frais", "loin", "entrega", "entregas", "envío", "domicilio", "reparto", "entregar", "lejos", "distancia", "liefern", "lieferung", "liefert", "liefergebühr", "versand", "entfernung", "weit", "consegna", "consegne", "consegnare", "distanza", "lontano", "taxa", "distância", "longe", "antar", "kirim", "pengiriman", "ongkir", "ongkos kirim", "jarak", "jauh", "配達", "出前", "デリバリー", "送料", "届け", "距離", "배달", "배송", "배달비", "거리", "外卖", "外賣", "送餐", "配送", "送货", "运费", "送到", "距离", "เดลิเวอรี่", "ค่าส่ง", "ส่ง", "ระยะทาง"],
    },
    {
      pageFacts: ["addressAndPhone"],
      words: ["where", "location", "located", "phone", "call", "contact", "zalo", "hotline", "directions", "ở đâu", "chỗ nào", "điện thoại", "số điện thoại", "sđt", "liên hệ", "où", "téléphone", "appeler", "contacter", "situé", "située", "dónde", "teléfono", "llamar", "ubicación", "ubicado", "wo", "telefon", "telefonnummer", "anrufen", "kontakt", "dove", "telefono", "chiamare", "onde", "telefone", "ligar", "contato", "di mana", "dimana", "telepon", "hubungi", "lokasi", "どこ", "場所", "電話", "連絡", "어디", "위치", "전화", "연락", "哪里", "哪裡", "在哪", "位置", "电话", "联系", "ที่ไหน", "โทร", "ติดต่อ"],
    },
  ];

  /**
   * Signs that a message orders rather than asks. Lists of dishes next to an order
   * made a small model swap the items, so an order gets only the page's other facts.
   * An item for a named person, as in "for Minh" or "cho An", or a number, is an order.
   * So is an order verb in a message that does not ask a question.
   */
  static FOR_SOMEONE = /(?<![\p{L}\p{M}])(?:[Ff]or|[Cc]ho|[Pp]our|[Pp]ara|[Ff]ür|[Pp]er|[Uu]ntuk)\s+\p{Lu}/u;
  static QUESTION_WORD = /(?<![\p{L}\p{M}])(?:nào|gì|mấy|bao nhiêu|sao|đâu|which|what|whats|what's|when|where|how|who|why|quel|quels|quelle|quelles|quoi|comment|combien|où|quand|qué|cuál|cuáles|cuánto|cuántos|cómo|dónde|cuándo|welche|welcher|welches|wie|wann|quali|quale|cosa|quais|qual|quanto|onde|apa|berapa|kapan|bagaimana)(?![\p{L}\p{M}])|何|どれ|どの|いつ|どこ|什么|哪|几|多少|무엇|뭐|어떤|언제|어디|อะไร|ไหน|เท่าไหร่|กี่/iu;
  static ORDER_VERB = /(?<![\p{L}\p{M}])(?:add|order|want|i'd like|i would like|i'll have|give me|get me|thêm|đặt|lấy|gọi|cho mình|cho tôi|cho em|muốn|je veux|je voudrais|ajoute|ajoutez|commander|quiero|queremos|añade|pedir|möchte|bestellen|vorrei|aggiungi|quero|pesan|tambah)(?![\p{L}\p{M}])|注文|ください|下さい|お願い|我要|来一|주세요|주문|ขอ|สั่ง/iu;

  /**
   * Tell whether a message orders rather than asks: it uses an order verb and no
   * question word, or it names someone or a number and asks nothing.
   *
   * :param text: The visitor's message.
   * :return: True for an order.
   */
  static looksLikeOrder(text) {
    if (App.QUESTION_WORD.test(text)) {
      return false;
    }
    if (App.ORDER_VERB.test(text)) {
      return true;
    }
    return !/[?？؟]/.test(text) && (App.FOR_SOMEONE.test(text) || /\d/.test(text));
  }

  /**
   * Build the test for a topic's words. Words in scripts written without spaces, and
   * Korean, whose endings join the word, match anywhere; the others as whole words.
   *
   * :param words: The topic's words.
   * :return: A case-insensitive regular expression.
   */
  static topicPattern(words) {
    const unspaced = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u;
    const escape = (word) => word.normalize("NFC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const whole = words.filter((word) => !unspaced.test(word)).map(escape);
    const anywhere = words.filter((word) => unspaced.test(word)).map(escape);
    const parts = [];
    if (whole.length) {
      parts.push(`(?<![\\p{L}\\p{M}\\p{N}])(?:${whole.join("|")})(?![\\p{L}\\p{M}\\p{N}])`);
    }
    if (anywhere.length) {
      parts.push(anywhere.join("|"));
    }
    return new RegExp(parts.join("|"), "iu");
  }

  /**
   * Give the facts that answer a visitor's message, found by the words it uses. NoKey
   * adds them to the message, so a small model finds them next to the question rather
   * than far back in the chat, where it tends to copy an earlier reply instead.
   *
   * :param text: The visitor's message.
   * :param language: The message's language, such as "Vietnamese", or null.
   * :return: The facts, one per line, or "" when the message asks about none.
   */
  static factsFor(text, language) {
    const value = String(text ?? "").normalize("NFC");
    // Vietnamese visitors need no English names next to the dishes.
    const lists = App.menuLists(language !== "Vietnamese");
    const pageFacts = App.factsIn(document);
    const order = App.looksLikeOrder(value);
    const facts = [];
    for (const topic of App.TOPICS) {
      if (!App.topicPattern(topic.words).test(value)) {
        continue;
      }
      // Dish names next to an order make a small model swap its items.
      const dishes = !order;
      // One dish per line, as the reply should list them.
      for (const name of dishes ? topic.lists || [] : []) {
        facts.push(`${name}:\n${lists[name].map((dish) => `- ${dish}`).join("\n") || "- none"}`);
      }
      if (dishes && topic.allergens) {
        facts.push(`allergens:\n${App.MENU.map((item) => `- ${item.name}: ${item.allergens}`).join("\n")}`);
      }
      for (const name of topic.pageFacts || []) {
        if (pageFacts[name] && pageFacts[name].text) {
          facts.push(`${name}: ${pageFacts[name].text}`);
        }
      }
      if (topic.prepTime) {
        facts.push(`preparation: an order is ready ${App.PREP_MINUTES} minutes after it is placed at the earliest.`);
      }
    }
    if (!facts.length) {
      return "";
    }
    return `facts for this question:\n${[...new Set(facts)].join("\n")}`;
  }

  /**
   * Write the order in one short line for the model: its version, each person's
   * plates and the subtotal. NoKey adds it to each new visitor message.
   *
   * :return: The note.
   */
  orderNote() {
    const cart = this.cartState();
    const now = App.vietnamTime(App.now());
    if (!cart.lines.length) {
      return `the visitor's order is empty (version ${cart.version}). Vietnam time ${now.time}.`;
    }
    const people = [];
    for (const person of this.people()) {
      const lines = [];
      for (const line of cart.lines) {
        if (line.person === person) {
          lines.push(`${line.quantity} × ${line.name}`);
        }
      }
      people.push(`${person || "no name"} pays ${App.money(this.personSubtotal(person))} for ${lines.join(", ")}`);
    }
    return `the visitor's order now (version ${cart.version}): ${people.join("; ")}. Subtotal ${cart.subtotal} before any delivery fee. Vietnam time ${now.time}.`;
  }

  /**
   * Describe the delivery areas and the free-delivery threshold.
   *
   * :return: The areas by id with label and fee, and the threshold.
   */
  static deliveryState() {
    const zones = {};
    for (const [id, zone] of Object.entries(App.DELIVERY_ZONES)) {
      zones[id] = {
        label: zone.label,
        fee: App.money(zone.fee),
      };
    }
    return {
      zones: zones,
      freeFrom: App.money(App.FREE_DELIVERY_FROM),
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
    for (const [topic, id] of Object.entries(App.FACTS)) {
      const element = doc.querySelector(`#${id}`);
      facts[topic] = element ? App.fact(element) : null;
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
        text: App.plain(link.textContent),
        href: link.href,
      });
    }
    return {
      text: App.plain(element.textContent),
      links: links,
    };
  }

  /**
   * Describe the cart: its version, each line, each person's subtotal and the subtotal.
   *
   * :return: The cart as plain JSON.
   */
  cartState() {
    const lines = [];
    for (const line of this.lines) {
      const item = App.findItem(line.id);
      lines.push({
        id: line.id,
        name: item.name,
        person: line.person,
        quantity: line.quantity,
        lineTotal: App.money(item.price * line.quantity),
      });
    }
    const people = [];
    for (const person of this.people()) {
      people.push({
        person: person,
        subtotal: App.money(this.personSubtotal(person)),
      });
    }
    return {
      version: this.version,
      lines: lines,
      people: people,
      subtotal: App.money(this.subtotal()),
    };
  }

  /**
   * Add up one person's lines.
   *
   * :param person: The cleaned person name.
   * :return: The subtotal in đồng.
   */
  personSubtotal(person) {
    let total = 0;
    for (const line of this.lines) {
      if (line.person === person) {
        total += App.findItem(line.id).price * line.quantity;
      }
    }
    return total;
  }

  // ----- Ordering ------------------------------------------------------------------

  /**
   * Work out the delivery fee for a subtotal.
   *
   * :param fulfillment: "pickup" or "delivery".
   * :param zone: A key of DELIVERY_ZONES, for delivery.
   * :param subtotal: The subtotal in đồng.
   * :return: The fee in đồng.
   */
  static deliveryFee(fulfillment, zone, subtotal) {
    if (fulfillment !== "delivery" || subtotal >= App.FREE_DELIVERY_FROM) {
      return 0;
    }
    return App.DELIVERY_ZONES[zone].fee;
  }

  /**
   * Split the bill: each person pays their own lines and an equal share of the delivery
   * fee. A remainder of the fee that does not split evenly goes to the first person, so
   * the shares always add up to the total.
   *
   * :param fee: The delivery fee in đồng.
   * :return: One entry per person with their items, fee share and total, as numbers.
   */
  splitBill(fee) {
    const people = this.people();
    const share = Math.floor(fee / people.length);
    const remainder = fee - share * people.length;
    const split = [];
    for (let index = 0; index < people.length; index += 1) {
      const person = people[index];
      const feeShare = share + (index === 0 ? remainder : 0);
      const items = this.personSubtotal(person);
      split.push({
        person: person,
        items: items,
        deliveryShare: feeShare,
        total: items + feeShare,
      });
    }
    return split;
  }

  /**
   * Check a pickup or delivery time against the opening hours and the clock.
   *
   * :param day: "today" or "tomorrow".
   * :param time: HH:MM, or "" for as soon as possible (today only).
   * :param now: Vietnam's time now, in minutes after midnight.
   * :return: A refusal, or {ok: true, when} with the readable time.
   */
  static checkTime(day, time, now) {
    if (day !== "today" && day !== "tomorrow") {
      return App.refusal("Please choose today or tomorrow.", "orderDay");
    }
    if (!time) {
      if (day === "tomorrow") {
        return App.refusal("For tomorrow, please give a time between "
          + `${App.clock(App.OPEN)} and ${App.clock(App.LAST_ORDER)}.`, "orderTime");
      }
      if (now < App.OPEN) {
        return App.refusal(`The kitchen opens at ${App.clock(App.OPEN)}. Please give a time today from ${App.clock(App.OPEN)}.`, "orderTime");
      }
      if (!App.asapWorks(now)) {
        return App.refusal("The kitchen can't have an order ready today anymore. "
          + `Please order for tomorrow, between ${App.clock(App.OPEN)} and ${App.clock(App.LAST_ORDER)}.`, "orderTime");
      }
      return {
        ok: true,
        when: `today, as soon as possible (about ${App.PREP_MINUTES} minutes)`,
      };
    }
    if (!App.TIME.test(time)) {
      return App.refusal("Please give the time as HH:MM on a 24-hour clock, such as 18:30.", "orderTime");
    }
    const asked = App.minutes(time);
    if (asked < App.OPEN || asked > App.LAST_ORDER) {
      return App.refusal(`Pickup and delivery times are between ${App.clock(App.OPEN)} and ${App.clock(App.LAST_ORDER)}, Vietnam time.`, "orderTime");
    }
    if (day === "today" && asked < now + App.PREP_MINUTES) {
      const earliest = App.earliestToday(now);
      return App.refusal(earliest === null
        ? `There is no time left today. Please order for tomorrow, between ${App.clock(App.OPEN)} and ${App.clock(App.LAST_ORDER)}.`
        : `The kitchen needs ${App.PREP_MINUTES} minutes. The earliest time today is ${earliest}.`, "orderTime");
    }
    return {
      ok: true,
      when: `${day} at ${time}`,
    };
  }

  /**
   * Check a demo order against the current cart without placing it.
   *
   * :param details: customerName, fulfillment ("pickup" or "delivery"), deliveryZone and
   *   address for delivery, orderDay ("today" or "tomorrow"), orderTime (HH:MM, or empty
   *   for as soon as possible today) and expectedVersion.
   * :return: A refusal, or {ok: true} with the name, destination, time, lines, the bill
   *   split by person, and the fee and total.
   */
  checkOrder(details) {
    if (!this.lines.length) {
      return App.refusal("The order is empty. Add a dish to get started.", "cart");
    }
    if (details.expectedVersion !== this.version) {
      return App.refusal("The order has changed since it was read. Read it again and check it with the visitor before ordering.", "expectedVersion");
    }
    const name = App.plain(details.customerName || "");
    if (!name) {
      return App.refusal("Please enter your name.", "customerName");
    }
    if (name.length > 80) {
      return App.refusal("Please keep the name under 80 characters.", "customerName");
    }
    if (details.fulfillment !== "pickup" && details.fulfillment !== "delivery") {
      return App.refusal("Please choose pickup or delivery.", "fulfillment");
    }
    const delivery = details.fulfillment === "delivery";
    let zone = "";
    let address = "";
    if (delivery) {
      zone = String(details.deliveryZone || "");
      if (!Object.hasOwn(App.DELIVERY_ZONES, zone)) {
        return App.refusal("Please choose how far the address is: under 2 km or 2 to 4 km. We don't deliver further than 4 km.", "deliveryZone");
      }
      address = App.plain(details.address || "");
      if (!address) {
        return App.refusal("Please enter a delivery address.", "address");
      }
      if (address.length > 300) {
        return App.refusal("Please keep the address under 300 characters.", "address");
      }
    }
    const day = String(details.orderDay || "today");
    const time = String(details.orderTime || "").trim();
    const timing = App.checkTime(day, time, App.vietnamTime(App.now()).minutes);
    if (!timing.ok) {
      return timing;
    }
    const subtotal = this.subtotal();
    const fee = App.deliveryFee(details.fulfillment, zone, subtotal);
    const split = [];
    for (const share of this.splitBill(fee)) {
      split.push({
        person: share.person || "No name",
        items: App.money(share.items),
        deliveryShare: App.money(share.deliveryShare),
        total: App.money(share.total),
      });
    }
    return {
      ok: true,
      name: name,
      fulfillment: details.fulfillment,
      deliveryZone: zone,
      address: address,
      destination: delivery
        ? `Delivery to ${address} (${App.DELIVERY_ZONES[zone].label})`
        : "Pickup at Cơm Tấm Cô Ba",
      day: day,
      when: timing.when,
      lines: this.cartState().lines,
      split: split,
      subtotal: App.money(subtotal),
      deliveryFee: App.money(fee),
      total: App.money(subtotal + fee),
    };
  }

  /**
   * Make the order from a check that passed, with a new order number.
   *
   * :param check: The result of checkOrder() when it passed.
   * :return: The order.
   */
  static orderFrom(check) {
    const order = {
      orderId: `DEMO-${App.now().getTime()}`,
    };
    for (const key of ["name", "fulfillment", "deliveryZone", "address", "destination", "day", "when",
      "lines", "split", "subtotal", "deliveryFee", "total"]) {
      order[key] = check[key];
    }
    return order;
  }

  /**
   * Place the demo order for the whole cart, show its confirmation and empty the cart.
   * Nothing is paid, sent or cooked. It leaves the page's form and focus alone.
   *
   * :param details: The same details as checkOrder().
   * :return: {ok: true, order, cart}, or a refusal from checkOrder().
   */
  placeOrder(details) {
    const check = this.checkOrder(details);
    if (!check.ok) {
      return check;
    }
    const order = App.orderFrom(check);
    document.querySelector("#order-summary").textContent =
      `${order.name}, your order ${order.orderId} is received. ${order.destination}, ${order.when}. Pay cash when you get it.`;
    const rows = [];
    for (const share of order.split) {
      rows.push(App.element("li", `${share.person}: ${share.total} (food ${share.items}, delivery ${share.deliveryShare})`));
    }
    document.querySelector("#order-split").replaceChildren(...rows);
    document.querySelector("#order-total").textContent =
      `Total: ${order.total} (food ${order.subtotal}, delivery ${order.deliveryFee})`;
    this.latestOrder = order;
    this.lines = [];
    this.version += 1;
    this.renderCart();
    for (const field of [this.nameField, this.address, this.timeField, this.zoneField, this.dayField]) {
      field.setCustomValidity("");
    }
    this.confirmation.hidden = false;
    return {
      ok: true,
      order: JSON.parse(JSON.stringify(order)),
      cart: this.cartState(),
    };
  }

  /**
   * Find the form field a refusal is about.
   *
   * :param field: The refusal's field name.
   * :return: The form field, or null when the refusal is not about one.
   */
  formField(field) {
    const fields = {
      customerName: this.nameField,
      address: this.address,
      deliveryZone: this.zoneField,
      orderDay: this.dayField,
      orderTime: this.timeField,
    };
    return Object.hasOwn(fields, field) ? fields[field] : null;
  }

  /**
   * Handle the checkout form: place the order with the cart the visitor sees, or show
   * the site's message on the field it is about.
   *
   * :param event: The submit event.
   */
  onSubmit(event) {
    event.preventDefault();
    if (!this.lines.length) {
      return;
    }
    const result = this.placeOrder({
      customerName: this.nameField.value,
      fulfillment: this.fulfillment.value,
      deliveryZone: this.zoneField.value,
      address: this.address.value,
      orderDay: this.dayField.value,
      orderTime: this.timeField.value,
      expectedVersion: this.version,
    });
    if (!result.ok) {
      const field = this.formField(result.field);
      if (field !== null) {
        field.setCustomValidity(result.reason);
        this.form.reportValidity();
      } else {
        document.querySelector("#cart-status").textContent = result.reason;
      }
      return;
    }
    this.form.reset();
    this.updateFulfillment();
    this.confirmation.focus();
  }

  /**
   * Clear a field's message as soon as the visitor edits it.
   *
   * :param event: The input event.
   */
  clearMessage(event) {
    event.target.setCustomValidity("");
  }
}

// Start only on the site's page, not in a frame or a test that has none of its elements.
if (typeof document !== "undefined" && document.querySelector("#menu-items")) {
  App.page = new App();
  App.page.start();
}
