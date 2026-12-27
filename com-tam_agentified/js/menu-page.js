import { OrderRules } from "./order-rules.js";
import { PageState } from "./page-state.js";
import { Prices } from "./prices.js";
import { RestaurantData } from "./restaurant-data.js";

/**
 * Shows Cơm Tấm Cô Ba's page: the menu, the group cart, the checkout form and the demo
 * order's confirmation. js/app.js starts one, App.page, and keeps its state in page memory.
 *
 * The page's own buttons and form call its operations, and so do the assistant's actions
 * (site-actions.js), so every caller follows one set of rules. The operations check their
 * whole input first, refuse by returning {ok: false, reason, field} and change nothing
 * then. Cart, OrderRules and PageState hold the rules; the page shows what they return.
 * Focus moves and form resets stay in the page's own handlers.
 *
 * The restaurant is in Vietnam, so opening hours and "today" use Vietnam time
 * (Asia/Ho_Chi_Minh), whatever the visitor's own time zone is.
 */
export class MenuPage {
  /**
   * Find the page's elements and keep the cart the page shows.
   *
   * :param doc: The page's document.
   * :param cart: The visitor's order before it is placed: a Cart, empty on a new page.
   */
  constructor(doc, cart) {
    this.doc = doc;
    // The visitor's order before it is placed: its lines by person and its version.
    this.cart = cart;
    this.latestOrder = null;
    this.form = doc.querySelector("#checkout-form");
    this.nameField = doc.querySelector("#customer-name");
    this.fulfillment = doc.querySelector("#fulfillment");
    this.zoneField = doc.querySelector("#delivery-zone");
    this.address = doc.querySelector("#address");
    this.dayField = doc.querySelector("#order-day");
    this.timeField = doc.querySelector("#order-time");
    this.personField = doc.querySelector("#person-name");
    this.cartList = doc.querySelector("#cart-items");
    this.confirmation = doc.querySelector("#confirmation");
  }

  // ----- Small helpers -------------------------------------------------------------

  /**
   * Create an element with optional text and class. textContent keeps visitor input as data.
   *
   * :param tag: The tag name.
   * :param text: The text, or undefined for none.
   * :param className: The class, or undefined for none.
   * :return: The new element.
   */
  element(tag, text, className) {
    const node = this.doc.createElement(tag);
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
  button(text, label, handler) {
    const node = this.element("button", text);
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
   * Render the menu by section, each item with its own Add button. The Add button puts
   * the item on the line of the person named in the "Who is this for?" field.
   */
  renderMenu() {
    const list = this.doc.querySelector("#menu-items");
    for (const [category, title] of Object.entries(RestaurantData.CATEGORIES)) {
      const section = this.element("div", undefined, "menu-section");
      section.append(this.element("h3", title, "menu-section-title"));
      for (const item of RestaurantData.MENU) {
        if (item.category !== category) {
          continue;
        }
        // The picture comes from the stylesheet, by dish and section.
        const article = this.element("article", undefined, `menu-item cat-${item.category} item-${item.id}`);
        const art = this.element("div", undefined, "item-art");
        art.setAttribute("aria-hidden", "true");
        article.append(art);
        const heading = this.element("div", undefined, "item-heading");
        const names = this.element("div", undefined, "item-names");
        names.append(this.element("h4", item.name), this.element("p", item.english, "item-english"));
        heading.append(names, this.element("strong", Prices.money(item.price)));
        const tags = this.element("div", undefined, "item-tags");
        tags.append(this.element("span", item.dietary, "tag"));
        if (item.spicy) {
          tags.append(this.element("span", "Spicy", "tag tag-spicy"));
        }
        const actions = this.element("div", undefined, "item-actions");
        actions.append(this.element("span", `Allergens: ${item.allergens}`, "allergens"),
          this.button("Add", `Add ${item.name} to the order`, this.addFromButton.bind(this, item.id)));
        const body = this.element("div", undefined, "item-body");
        body.append(heading, this.element("p", item.description, "item-description"), tags, actions);
        article.append(body);
        section.append(article);
      }
      list.append(section);
    }
  }

  // ----- Cart ----------------------------------------------------------------------

  /**
   * Set the exact quantity of each listed item for each listed person. 0 removes the
   * line, and lines not listed stay as they are. Every line is checked first.
   *
   * :param lines: A list of {id, person, quantity}; leave person out for nobody in
   *   particular.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  setQuantities(lines) {
    return this.showChange(this.cart.setQuantities(lines));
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
    return this.showChange(this.cart.addItem(id, quantity, person));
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
    return this.showChange(this.cart.addItems(items));
  }

  /**
   * Show a cart change on the page: rebuild the cart and say in the cart's status line
   * what each changed line now holds.
   *
   * :param change: What a Cart change returned: {ok: true, lines} with the lines it set,
   *   or a refusal.
   * :return: {ok: true, placed: false, next, cart} with the new version, or the refusal.
   */
  showChange(change) {
    if (!change.ok) {
      return change;
    }
    const messages = [];
    for (const line of change.lines) {
      const owner = line.person ? ` for ${line.person}` : "";
      messages.push(`${RestaurantData.findItem(line.id).name}${owner}: ${line.quantity}.`);
    }
    this.renderCart();
    this.doc.querySelector("#cart-status").textContent =
      `${messages.join(" ")} Subtotal ${Prices.money(this.cart.subtotal())}.`;
    // Small models read a changed order as a placed one; this says it is not.
    return {
      ok: true,
      placed: false,
      next: "The order is not placed yet. To place it, the visitor gives their name and chooses pickup or delivery.",
      cart: this.cart.state(),
    };
  }

  /**
   * Handle a menu Add button: add one for the person in the "Who is this for?" field.
   *
   * :param id: The menu id.
   */
  addFromButton(id) {
    const result = this.addItem(id, 1, this.personField.value);
    if (!result.ok) {
      this.doc.querySelector("#cart-status").textContent = result.reason;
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
        quantity: Math.min(RestaurantData.QUANTITY_MAX, Math.max(0, this.cart.quantityOf(id, person) + change)),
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
    const active = this.doc.activeElement;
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
    for (const person of this.cart.people()) {
      const group = this.element("li", undefined, "cart-person");
      const title = this.element("div", undefined, "cart-person-title");
      let personTotal = 0;
      const rows = this.element("ul", undefined, "cart-lines");
      for (const line of this.cart.lines) {
        if (line.person !== person) {
          continue;
        }
        const item = RestaurantData.findItem(line.id);
        personTotal += item.price * line.quantity;
        const owner = person ? ` for ${person}` : "";
        const row = this.element("li");
        const text = this.element("div", undefined, "cart-line");
        text.append(this.element("span", item.name), this.element("span", Prices.money(item.price * line.quantity)));
        const controls = this.element("div", undefined, "quantity-controls");
        controls.append(
          this.button("−", `One less ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, -1)),
          this.element("span", String(line.quantity), "quantity"),
          this.button("+", `One more ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, 1)),
          this.button("Remove", `Remove ${item.name}${owner}`, this.stepFromButton.bind(this, line.id, person, -RestaurantData.QUANTITY_MAX)));
        row.append(text, controls);
        rows.append(row);
      }
      title.append(this.element("strong", person || "No name"), this.element("span", Prices.money(personTotal)));
      group.append(title, rows);
      this.cartList.append(group);
    }
    this.doc.querySelector("#empty-cart").hidden = this.cart.lines.length > 0;
    this.doc.querySelector("#cart-total").textContent = Prices.money(this.cart.subtotal());
    this.doc.querySelector("#place-order").disabled = this.cart.lines.length === 0;
  }

  /**
   * Show the delivery fields only for delivery, and require them then.
   */
  updateFulfillment() {
    const delivery = this.fulfillment.value === "delivery";
    this.doc.querySelector("#delivery-fields").hidden = !delivery;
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
    return PageState.getState(this.cart, this.latestOrder, this.doc);
  }

  /**
   * Write the order in one short line for the model: its version, each person's
   * plates and the subtotal. NoKey adds it to each new visitor message.
   *
   * :return: The note.
   */
  orderNote() {
    return this.cart.orderNote();
  }

  // ----- Ordering ------------------------------------------------------------------

  /**
   * Split the bill: each person pays their own lines and an equal share of the delivery
   * fee. A remainder of the fee that does not split evenly goes to the first person, so
   * the shares always add up to the total.
   *
   * :param fee: The delivery fee in đồng.
   * :return: One entry per person with their items, fee share and total, as numbers.
   */
  splitBill(fee) {
    return this.cart.splitBill(fee);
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
    return OrderRules.checkOrder(this.cart, details);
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
    const order = OrderRules.orderFrom(check);
    this.doc.querySelector("#order-summary").textContent =
      `${order.name}, your order ${order.orderId} is received. ${order.destination}, ${order.when}. Pay cash when you get it.`;
    const rows = [];
    for (const share of order.split) {
      rows.push(this.element("li", `${share.person}: ${share.total} (food ${share.items}, delivery ${share.deliveryShare})`));
    }
    this.doc.querySelector("#order-split").replaceChildren(...rows);
    this.doc.querySelector("#order-total").textContent =
      `Total: ${order.total} (food ${order.subtotal}, delivery ${order.deliveryFee})`;
    this.latestOrder = order;
    this.cart.clear();
    this.renderCart();
    for (const field of [this.nameField, this.address, this.timeField, this.zoneField, this.dayField]) {
      field.setCustomValidity("");
    }
    this.confirmation.hidden = false;
    return {
      ok: true,
      order: JSON.parse(JSON.stringify(order)),
      cart: this.cart.state(),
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
    if (!this.cart.lines.length) {
      return;
    }
    const result = this.placeOrder({
      customerName: this.nameField.value,
      fulfillment: this.fulfillment.value,
      deliveryZone: this.zoneField.value,
      address: this.address.value,
      orderDay: this.dayField.value,
      orderTime: this.timeField.value,
      expectedVersion: this.cart.version,
    });
    if (!result.ok) {
      const field = this.formField(result.field);
      if (field !== null) {
        field.setCustomValidity(result.reason);
        this.form.reportValidity();
      } else {
        this.doc.querySelector("#cart-status").textContent = result.reason;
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
