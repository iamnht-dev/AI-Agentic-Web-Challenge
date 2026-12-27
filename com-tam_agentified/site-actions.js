// Registers Cơm Tấm Cô Ba's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps an operation of App.page, the running page that js/app.js starts, so
// the assistant and the page's own buttons share one set of rules. All the rules (opening
// hours, delivery fees, the bill split) live in the modules under js/ (js/cart.js,
// js/order-rules.js, js/vietnam-time.js), not in the model's instructions, so even a
// small model gets them right. js/app.js is imported by the same URL that index.html
// uses, so there is one page state.
import { App } from "./js/app.js";
import { RestaurantData } from "./js/restaurant-data.js";

/**
 * Describes the restaurant page's operations as actions the agents can call.
 *
 * The runtime checks arguments against inputSchema before execute runs, and asks the
 * visitor to confirm "irreversible" actions first. Operations refuse bad input by
 * returning {ok: false, reason, field} and change nothing then.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.addToCartAction());
    actions.register(SiteActions.setCartQuantitiesAction());
    actions.register(SiteActions.placeDemoOrderAction());
  }

  /**
   * Describe the read action that returns the page's data and current state.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      name: "get_restaurant_state",
      description: "Read the menu (ids, Vietnamese and English names, prices, dietary labels, spicy, allergens), the opening hours with whether an order now can be ready today, Vietnam's date and time, delivery areas and fees, the page's facts (kitchen, group orders, payment, address, phone), the order with its version, lines by person and each person's subtotal, and the latest demo order. Call it before answering about any of these, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readState,
    };
  }

  /**
   * Return a fresh copy of the page state.
   *
   * :return: The page state as plain JSON data.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * List the menu ids, for an enum.
   *
   * :return: The ids in menu order.
   */
  static ids() {
    const ids = [];
    for (const item of RestaurantData.MENU) {
      ids.push(item.id);
    }
    return ids;
  }

  /**
   * Describe each menu id with the dish's names, so a model can pick the right id
   * without reading the menu first. Small models that run in the browser need this.
   *
   * :return: The id description.
   */
  static idDescription() {
    const names = [];
    for (const item of RestaurantData.MENU) {
      names.push(`${item.id} = ${item.name} (${item.english})`);
    }
    return `Menu id: ${names.join("; ")}.`;
  }

  /**
   * Describe the write that adds dishes and drinks to the order, for one person or a
   * whole group in one call.
   *
   * :return: The action definition.
   */
  static addToCartAction() {
    return {
      name: "add_to_cart",
      description: "Call it only when the visitor asks. Adds dishes and drinks to the visible order, keeping the rest: one entry per item and person, all in one call for a whole group. Add only the items the visitor named, in the quantities they gave. Give each entry the person it is for, so the bill can be split. Returns the order with its new version, or ok false with a reason. Does not place the order.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            minItems: 1,
            maxItems: 40,
            description: "One entry per item and person.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "quantity"],
              properties: {
                id: {
                  type: "string",
                  enum: SiteActions.ids(),
                  description: SiteActions.idDescription(),
                },
                quantity: {
                  type: "integer",
                  minimum: 1,
                  maximum: RestaurantData.QUANTITY_MAX,
                  description: "How many to add.",
                },
                person: {
                  type: "string",
                  maxLength: RestaurantData.PERSON_MAX,
                  description: "Who in the group it is for, such as \"Minh\". For the visitor, the name they give for themself. Leave it out when nobody is named.",
                },
              },
            },
          },
        },
      },
      execute: SiteActions.addToCart,
    };
  }

  /**
   * Add the items through the page's own cart operation.
   *
   * :param args: The validated arguments with items.
   * :return: The updated order, or a refusal.
   */
  static addToCart(args) {
    return App.page.addItems(args.items);
  }

  /**
   * Describe the write that sets exact quantities, which also removes lines.
   *
   * :return: The action definition.
   */
  static setCartQuantitiesAction() {
    return {
      name: "set_cart_quantities",
      description: "Call it only when the visitor asks to change, move or remove items. Sets the exact quantity of each listed item for each listed person; 0 removes that line, and lines not listed stay as they are. To move a plate to someone else, set it to 0 for one person and to the quantity for the other. Checks every line before changing any. Returns the order with its new version, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            minItems: 1,
            maxItems: 40,
            description: "One entry per line to change.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "quantity"],
              properties: {
                id: {
                  type: "string",
                  enum: SiteActions.ids(),
                  description: "Menu id from website_get_restaurant_state.",
                },
                person: {
                  type: "string",
                  maxLength: RestaurantData.PERSON_MAX,
                  description: "Whose line it is, as in the order's lines. Leave it out for a line with no name.",
                },
                quantity: {
                  type: "integer",
                  minimum: 0,
                  maximum: RestaurantData.QUANTITY_MAX,
                  description: "The new quantity; 0 removes the line.",
                },
              },
            },
          },
        },
      },
      execute: SiteActions.setCartQuantities,
    };
  }

  /**
   * Set quantities through the page's own cart operation.
   *
   * :param args: The validated arguments with items.
   * :return: The updated order, or a refusal.
   */
  static setCartQuantities(args) {
    return App.page.setQuantities(args.items);
  }

  /**
   * Describe the irreversible demo order that the visitor must confirm.
   *
   * :return: The action definition.
   */
  static placeDemoOrderAction() {
    return {
      name: "place_demo_order",
      description: "Place the demo order for the whole current order. First ask for the visitor's name and pickup or delivery; for delivery, also the address and whether it is under 2 km or 2 to 4 km away. Ask for a day and time only if they want one; leave both out for as soon as possible today. The site checks opening hours, the kitchen's preparation time, the delivery fee and the bill split, and refuses with a reason you pass on. In the turn you call it, first call website_get_restaurant_state and wait for its result: this needs the order's current version. The browser asks the visitor to confirm. Returns the order with its number and who pays what. No payment is taken.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["customerName", "fulfillment", "expectedVersion"],
        properties: {
          customerName: {
            type: "string",
            maxLength: 80,
            description: "The name the visitor gave.",
          },
          fulfillment: {
            type: "string",
            enum: ["pickup", "delivery"],
            description: "Pickup or delivery, as the visitor chose.",
          },
          deliveryZone: {
            type: "string",
            enum: Object.keys(RestaurantData.DELIVERY_ZONES),
            description: "For delivery only: \"near\" for under 2 km, \"far\" for 2 to 4 km, as the visitor said.",
          },
          address: {
            type: "string",
            maxLength: 300,
            description: "The delivery address the visitor gave. Only for delivery.",
          },
          orderDay: {
            type: "string",
            enum: ["today", "tomorrow"],
            description: "Today or tomorrow. Leave it out for today.",
          },
          orderTime: {
            type: "string",
            maxLength: 20,
            description: "A time as HH:MM on a 24-hour clock, Vietnam time, such as 18:30. Leave it out for as soon as possible today.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The latest order version in this turn: from website_get_restaurant_state, or from an order change made after that read.",
          },
        },
      },
      execute: SiteActions.placeDemoOrder,
    };
  }

  /**
   * Place the order through the same operation the page's own form uses.
   *
   * :param args: The validated, visitor-confirmed arguments.
   * :return: The order receipt, or {ok: false, reason} when the site refuses the order.
   */
  static placeDemoOrder(args) {
    return App.page.placeOrder(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
