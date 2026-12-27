import { Checks } from "./checks.js";
import { Prices } from "./prices.js";
import { RestaurantData } from "./restaurant-data.js";
import { VietnamTime } from "./vietnam-time.js";

/**
 * The visitor's order before it is placed: its lines by person, the totals, the bill
 * split, and the short note of the order that goes with each visitor message.
 *
 * Its changes check every line first, refuse by returning {ok: false, reason, field} and
 * change nothing then. Each change that goes through is one new version, so an order is
 * never placed from a cart the visitor did not see. The page shows the cart; this class
 * only keeps it.
 */
export class Cart {
  /**
   * Start with an empty cart at version 0.
   */
  constructor() {
    // Cart lines in the order they were first added: {id, person, quantity}.
    // person is "" when the line is for nobody in particular.
    this.lines = [];
    // Goes up on every cart change, so an order never uses a cart the visitor did not see.
    this.version = 0;
  }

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
      total += RestaurantData.findItem(line.id).price * line.quantity;
    }
    return total;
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
        total += RestaurantData.findItem(line.id).price * line.quantity;
      }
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
      return Checks.refusal("Name at least one dish or drink.", "items");
    }
    const seen = new Set();
    const clean = [];
    for (const line of lines) {
      if (!line || RestaurantData.findItem(line.id) === null) {
        return Checks.refusal(`The menu has no item with the id "${line ? line.id : ""}".`, "id");
      }
      const person = Checks.cleanPerson(line.person);
      if (person === null) {
        return Checks.refusal(`Give each person's name as text of at most ${RestaurantData.PERSON_MAX} characters.`, "person");
      }
      const key = `${line.id}\u0000${person}`;
      if (seen.has(key)) {
        return Checks.refusal("List each item only once per person.", "id");
      }
      seen.add(key);
      if (!Number.isInteger(line.quantity) || line.quantity < 0 || line.quantity > RestaurantData.QUANTITY_MAX) {
        return Checks.refusal(`Give each quantity as a whole number from 0 to ${RestaurantData.QUANTITY_MAX}.`, "quantity");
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
   * line, and lines not listed stay as they are. Every line is checked first, and the
   * whole change is one new version.
   *
   * :param lines: A list of {id, person, quantity}; leave person out for nobody in
   *   particular.
   * :return: {ok: true, lines} with the lines as set, names cleaned, or a refusal.
   */
  setQuantities(lines) {
    const checked = Cart.checkLines(lines);
    if (!checked.ok) {
      return checked;
    }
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
    }
    this.version += 1;
    return checked;
  }

  /**
   * Add a quantity of one item to a person's line, keeping the rest of the cart.
   *
   * :param id: The menu id.
   * :param quantity: How many to add, 1 or more.
   * :param person: Who it is for, or undefined for nobody in particular.
   * :return: What setQuantities() returns for the new line, or a refusal.
   */
  addItem(id, quantity, person) {
    if (RestaurantData.findItem(id) === null) {
      return Checks.refusal(`The menu has no item with the id "${id}".`, "id");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return Checks.refusal("Add at least one, as a whole number.", "quantity");
    }
    const name = Checks.cleanPerson(person);
    if (name === null) {
      return Checks.refusal(`Give the person's name as text of at most ${RestaurantData.PERSON_MAX} characters.`, "person");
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
   * :return: What setQuantities() returns for the new lines, or a refusal.
   */
  addItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return Checks.refusal("Name at least one dish or drink.", "items");
    }
    const totals = new Map();
    for (const item of items) {
      if (!item || RestaurantData.findItem(item.id) === null) {
        return Checks.refusal(`The menu has no item with the id "${item ? item.id : ""}".`, "id");
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        return Checks.refusal("Add at least one of each item, as a whole number.", "quantity");
      }
      const person = Checks.cleanPerson(item.person);
      if (person === null) {
        return Checks.refusal(`Give each person's name as text of at most ${RestaurantData.PERSON_MAX} characters.`, "person");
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
   * Empty the cart once its order is placed. That is a change too, so the version goes up.
   */
  clear() {
    this.lines = [];
    this.version += 1;
  }

  /**
   * Describe the cart: its version, each line, each person's subtotal and the subtotal.
   *
   * :return: The cart as plain JSON.
   */
  state() {
    const lines = [];
    for (const line of this.lines) {
      const item = RestaurantData.findItem(line.id);
      lines.push({
        id: line.id,
        name: item.name,
        person: line.person,
        quantity: line.quantity,
        lineTotal: Prices.money(item.price * line.quantity),
      });
    }
    const people = [];
    for (const person of this.people()) {
      people.push({
        person: person,
        subtotal: Prices.money(this.personSubtotal(person)),
      });
    }
    return {
      version: this.version,
      lines: lines,
      people: people,
      subtotal: Prices.money(this.subtotal()),
    };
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
   * Write the order in one short line for the model: its version, each person's
   * plates and the subtotal. NoKey adds it to each new visitor message.
   *
   * :return: The note.
   */
  orderNote() {
    const cart = this.state();
    const now = VietnamTime.vietnamTime(VietnamTime.now());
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
      people.push(`${person || "no name"} pays ${Prices.money(this.personSubtotal(person))} for ${lines.join(", ")}`);
    }
    return `the visitor's order now (version ${cart.version}): ${people.join("; ")}. Subtotal ${cart.subtotal} before any delivery fee. Vietnam time ${now.time}.`;
  }
}
