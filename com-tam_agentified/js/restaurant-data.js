/**
 * Cơm Tấm Cô Ba's menu and the facts its rules use: the menu sections, the opening hours,
 * the delivery areas and fees, the limits on an order line, and the ids of the page
 * elements that hold the facts only the page shows.
 *
 * Prices are whole Vietnamese đồng. index.html shows the same opening hours and delivery
 * fees to visitors, so change both together.
 */
export class RestaurantData {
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
   * Find a menu item by id.
   *
   * :param id: The menu id.
   * :return: The menu item, or null when no item has that id.
   */
  static findItem(id) {
    for (const item of RestaurantData.MENU) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }
}
