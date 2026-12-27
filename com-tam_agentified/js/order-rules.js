import { Checks } from "./checks.js";
import { Prices } from "./prices.js";
import { RestaurantData } from "./restaurant-data.js";
import { VietnamTime } from "./vietnam-time.js";

/**
 * The rules of a demo order: the check it passes before it is placed, and the order
 * made from a check that passed.
 *
 * The check reads the cart and changes nothing. It refuses by returning
 * {ok: false, reason, field}: the reason tells the visitor what to fix, and field names
 * the detail it is about. The page's form, its dialog and the assistant's action all
 * run this one check.
 */
export class OrderRules {
  /**
   * Check a demo order against the current cart without placing it.
   *
   * :param cart: The Cart to order.
   * :param details: customerName, fulfillment ("pickup" or "delivery"), deliveryZone and
   *   address for delivery, orderDay ("today" or "tomorrow"), orderTime (HH:MM, or empty
   *   for as soon as possible today) and expectedVersion.
   * :return: A refusal, or {ok: true} with the name, destination, time, lines, the bill
   *   split by person, and the fee and total.
   */
  static checkOrder(cart, details) {
    if (!cart.lines.length) {
      return Checks.refusal("The order is empty. Add a dish to get started.", "cart");
    }
    if (details.expectedVersion !== cart.version) {
      return Checks.refusal("The order has changed since it was read. Read it again and check it with the visitor before ordering.", "expectedVersion");
    }
    const name = Checks.plain(details.customerName || "");
    if (!name) {
      return Checks.refusal("Please enter your name.", "customerName");
    }
    if (name.length > 80) {
      return Checks.refusal("Please keep the name under 80 characters.", "customerName");
    }
    if (details.fulfillment !== "pickup" && details.fulfillment !== "delivery") {
      return Checks.refusal("Please choose pickup or delivery.", "fulfillment");
    }
    const delivery = details.fulfillment === "delivery";
    let zone = "";
    let address = "";
    if (delivery) {
      zone = String(details.deliveryZone || "");
      if (!Object.hasOwn(RestaurantData.DELIVERY_ZONES, zone)) {
        return Checks.refusal("Please choose how far the address is: under 2 km or 2 to 4 km. We don't deliver further than 4 km.", "deliveryZone");
      }
      address = Checks.plain(details.address || "");
      if (!address) {
        return Checks.refusal("Please enter a delivery address.", "address");
      }
      if (address.length > 300) {
        return Checks.refusal("Please keep the address under 300 characters.", "address");
      }
    }
    const day = String(details.orderDay || "today");
    const time = String(details.orderTime || "").trim();
    const timing = VietnamTime.checkTime(day, time, VietnamTime.vietnamTime(VietnamTime.now()).minutes);
    if (!timing.ok) {
      return timing;
    }
    const subtotal = cart.subtotal();
    const fee = Prices.deliveryFee(details.fulfillment, zone, subtotal);
    const split = [];
    for (const share of cart.splitBill(fee)) {
      split.push({
        person: share.person || "No name",
        items: Prices.money(share.items),
        deliveryShare: Prices.money(share.deliveryShare),
        total: Prices.money(share.total),
      });
    }
    return {
      ok: true,
      name: name,
      fulfillment: details.fulfillment,
      deliveryZone: zone,
      address: address,
      destination: delivery
        ? `Delivery to ${address} (${RestaurantData.DELIVERY_ZONES[zone].label})`
        : "Pickup at Cơm Tấm Cô Ba",
      day: day,
      when: timing.when,
      lines: cart.state().lines,
      split: split,
      subtotal: Prices.money(subtotal),
      deliveryFee: Prices.money(fee),
      total: Prices.money(subtotal + fee),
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
      orderId: `DEMO-${VietnamTime.now().getTime()}`,
    };
    for (const key of ["name", "fulfillment", "deliveryZone", "address", "destination", "day", "when",
      "lines", "split", "subtotal", "deliveryFee", "total"]) {
      order[key] = check[key];
    }
    return order;
  }
}
