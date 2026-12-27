import { Cart } from "./cart.js";
import { MenuPage } from "./menu-page.js";

/**
 * Starts Cơm Tấm Cô Ba's page. index.html loads this module.
 *
 * App.page is the running page. The assistant's actions (site-actions.js) and its
 * confirmation dialog (site.js) use it too, so they share the page's order and form.
 * They import this module by the URL index.html loads it from, so there is one page.
 */
export class App {
  /** The running menu page, set when this module loads on the site's page. */
  static page = null;

  /**
   * Create an empty cart and connect it to the page.
   *
   * :param doc: The page's document.
   * :return: The running menu page.
   */
  static start(doc) {
    const page = new MenuPage(doc, new Cart());
    page.start();
    return page;
  }
}

// Start only on the site's page, not in a frame or a test that has none of its elements.
if (typeof document !== "undefined" && document.querySelector("#menu-items")) {
  App.page = App.start(document);
}
