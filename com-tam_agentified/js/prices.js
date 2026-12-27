import { RestaurantData } from "./restaurant-data.js";

/**
 * Prices in Vietnamese đồng: how the page writes an amount, and the delivery fee.
 */
export class Prices {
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
   * Work out the delivery fee for a subtotal.
   *
   * :param fulfillment: "pickup" or "delivery".
   * :param zone: A key of RestaurantData.DELIVERY_ZONES, for delivery.
   * :param subtotal: The subtotal in đồng.
   * :return: The fee in đồng.
   */
  static deliveryFee(fulfillment, zone, subtotal) {
    if (fulfillment !== "delivery" || subtotal >= RestaurantData.FREE_DELIVERY_FROM) {
      return 0;
    }
    return RestaurantData.DELIVERY_ZONES[zone].fee;
  }
}
