// Answers the menu can give exactly, with no model. A small model copies an earlier
// list instead of reading the question: asked which soups there are, it repeated the
// vegetarian plates. Prices, categories and the other facts below come from the menu.
import { App } from "./script.js";
import { ToolPrompt } from "./nokey/translate.js";

/**
 * Exact answers for questions the menu itself can settle.
 */
export class Answers {
  /**
   * Words for a cheapest-item question. "re nhat" covers typing without diacritics.
   */
  static CHEAP = /rẻ nhất|rẻ nhat|re nhat|giá rẻ nhất|cheapest|least expensive|moins cher|más barat|mas barat|billigste|più economic|paling murah|安い|便宜|저렴|가장 싼|ถูกที่สุด/iu;

  /**
   * Words for a most-expensive question.
   */
  static DEAR = /đắt nhất|dat nhat|mắc nhất|mac nhat|most expensive|plus cher|más caro|mas caro|teuerste|一番高|最贵|最貴|비싼|แพงที่สุด/iu;

  /**
   * Words for soups. "canh" is a whole word, so it does not match inside another word.
   */
  static SOUP = /(?<![\p{L}\p{M}])(?:canh|soups?|soupes?|súp)(?![\p{L}\p{M}])|スープ|汤|湯|국물|ซุป/iu;

  /**
   * Words for drinks. "nước mắm" is fish sauce, not a drink, so it is not here.
   */
  static DRINK = /nước uống|đồ uống|nuoc uong|drinks?|beverages?|boissons?|bebidas?|getränke|飲み物|饮料|飲料|음료|เครื่องดื่ม|nước giải khát/iu;

  /**
   * The visitor is excluding drinks, as in "ko phải nước uống".
   */
  static NOT_DRINK = /không phải nước|ko phải nước|khong phai nuoc|không tính nước|ko tính nước|not a drink|no drinks|sans boisson|excepto bebida|except drinks|trừ nước|飲み物以外|음료 빼고|除了饮料|除了飲料/iu;

  /**
   * A negation in front of a property, such as "không cay" or "sans sauce".
   */
  static NEGATED = /(?<![\p{L}\p{M}])(?:không|not|no|sans|without|ohne|sin|tanpa)(?![\p{L}\p{M}])|ない|없음|没有|沒有|ไม่|なし/iu;

  /**
   * Words for food rather than drinks: "món ăn", not plain "món" (which can be anything).
   */
  static FOOD = /(?<![\p{L}\p{M}])(?:món ăn|mon an|đồ ăn|do an|thức ăn|thuc an)(?![\p{L}\p{M}])|\b(?:food|dishes|plats)\b/iu;

  /**
   * Words for the rice plates.
   */
  static RICE = /đĩa cơm|dia com|cơm tấm|com tam|rice plates?|plats de riz/iu;

  /**
   * Short lines, by language. An unknown language uses English.
   */
  static TEXT = {
    vi: {
      soup: "Canh:",
      soupOne: "Chỉ có một món canh:",
      none: "Không có món nào.",
      cheapest: "Món rẻ nhất:",
      cheapestFood: "Món ăn rẻ nhất, không tính nước uống:",
      cheapestSoup: "Canh rẻ nhất:",
      cheapestRice: "Đĩa cơm rẻ nhất:",
      dearest: "Món đắt nhất:",
      dearestFood: "Món ăn đắt nhất, không tính nước uống:",
      drinks: "Nước uống:",
      rice: "Cơm:",
      food: "Món ăn:",
      notSpicy: "Món không cay:",
      onlySpicy: "Món cay duy nhất",
      spicy: "Món cay:",
      vegetarian: "Món chay:",
      vegan: "Món thuần chay:",
      noFish: "Món không nước mắm:",
      fish: "Món có nước mắm:",
      payment: "Thanh toán tiền mặt khi nhận hoặc khi giao. Quán không nhận thẻ, chuyển khoản hay mã giảm giá.",
      hours: (open, close, last) => `Mở cửa mỗi ngày từ ${open} đến ${close}, giờ Việt Nam. Nhận hoặc giao lần cuối lúc ${last}.`,
      delivery: (near, far, free) => `Giao trong 4 km: ${near} dưới 2 km, ${far} từ 2 đến 4 km, miễn phí từ ${free}.`,
      empty: "Đơn đang trống.",
      each: "Mỗi người trả:",
      total: "Tổng",
      noDelivery: "Chưa gồm phí giao hàng.",
    },
    en: {
      soup: "Soups:",
      soupOne: "There is one soup:",
      none: "None.",
      cheapest: "Cheapest:",
      cheapestFood: "Cheapest food, not counting drinks:",
      cheapestSoup: "Cheapest soup:",
      cheapestRice: "Cheapest rice plate:",
      dearest: "Most expensive:",
      dearestFood: "Most expensive food, not counting drinks:",
      drinks: "Drinks:",
      rice: "Rice plates:",
      food: "Food:",
      notSpicy: "Not spicy:",
      onlySpicy: "The only spicy dish",
      spicy: "Spicy:",
      vegetarian: "Vegetarian:",
      vegan: "Vegan:",
      noFish: "No fish sauce:",
      fish: "With fish sauce:",
      payment: "Pay cash on pickup or delivery. No cards, transfers or discount codes.",
      hours: (open, close, last) => `Open every day, ${open} to ${close}, Vietnam time. The last pickup or delivery is at ${last}.`,
      delivery: (near, far, free) => `Delivery up to 4 km: ${near} under 2 km, ${far} from 2 to 4 km, free from ${free}.`,
      empty: "The order is empty.",
      each: "Each person pays:",
      total: "Total",
      noDelivery: "Delivery is not included.",
    },
    fr: {
      soup: "Soupes :",
      soupOne: "Il n'y a qu'une soupe :",
      none: "Aucune.",
      cheapest: "Le moins cher :",
      cheapestFood: "Le plat le moins cher, sans les boissons :",
      cheapestSoup: "La soupe la moins chère :",
      cheapestRice: "Le plat de riz le moins cher :",
      dearest: "Le plus cher :",
      dearestFood: "Le plat le plus cher, sans les boissons :",
      drinks: "Boissons :",
      rice: "Plats de riz :",
      food: "Plats :",
      notSpicy: "Sans piment :",
      onlySpicy: "Le seul plat pimenté",
      spicy: "Pimenté :",
      vegetarian: "Végétarien :",
      vegan: "Végan :",
      noFish: "Sans sauce de poisson :",
      fish: "Avec sauce de poisson :",
      payment: "Paiement en espèces au retrait ou à la livraison. Pas de carte, de virement, ni de code de réduction.",
      hours: (open, close, last) => `Ouvert tous les jours de ${open} à ${close}, heure du Vietnam. Dernier retrait ou livraison à ${last}.`,
      delivery: (near, far, free) => `Livraison jusqu'à 4 km : ${near} à moins de 2 km, ${far} de 2 à 4 km, gratuite à partir de ${free}.`,
      empty: "La commande est vide.",
      each: "Chacun paie :",
      total: "Total",
      noDelivery: "La livraison n'est pas comprise.",
    },
    ja: {
      soup: "スープ：",
      soupOne: "スープは一品だけです：",
      none: "ありません。",
      cheapest: "一番安いもの：",
      cheapestFood: "飲み物を除いて一番安い料理：",
      cheapestSoup: "一番安いスープ：",
      cheapestRice: "一番安いご飯もの：",
      dearest: "一番高いもの：",
      dearestFood: "飲み物を除いて一番高い料理：",
      drinks: "飲み物：",
      rice: "ご飯もの：",
      food: "料理：",
      notSpicy: "辛くないもの：",
      onlySpicy: "辛いのはこれだけ",
      spicy: "辛いもの：",
      vegetarian: "ベジタリアン：",
      vegan: "ヴィーガン：",
      noFish: "魚醤なし：",
      fish: "魚醤あり：",
      payment: "お支払いは、受け取りまたは配達のときに現金のみです。カード、振り込み、割引コードは使えません。",
      hours: (open, close, last) => `営業時間は毎日 ${open}〜${close}（ベトナム時間）です。受け取りと配達は ${last} までです。`,
      delivery: (near, far, free) => `配達は 4 km までです。2 km 未満は ${near}、2〜4 km は ${far}、${free} 以上は無料です。`,
      empty: "注文は空です。",
      each: "各自の金額：",
      total: "合計",
      noDelivery: "配達料は含まれていません。",
    },
  };

  /**
   * Turn informal "ko" into "không", so "ko phải nước uống" is read as a negation.
   *
   * :param text: The visitor's message.
   * :return: The message in NFC, with that one word expanded.
   */
  static normalize(text) {
    return String(text ?? "").normalize("NFC").replace(/(?<![\p{L}\p{M}])ko(?![\p{L}\p{M}])/giu, "không");
  }

  /**
   * The language code for a message: vi, en, fr or ja, else en.
   *
   * :param text: The visitor's message, already normalized.
   * :return: The code.
   */
  static lang(text) {
    const name = ToolPrompt.detectLanguage(text);
    const codes = {Vietnamese: "vi", English: "en", French: "fr", Japanese: "ja"};
    if (codes[name]) {
      return codes[name];
    }
    if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(text)) {
      return "vi";
    }
    return "en";
  }

  /**
   * The lines for a language, English when that language has none.
   *
   * :param lang: The language code.
   * :return: The lines.
   */
  static text(lang) {
    return Answers.TEXT[lang] || Answers.TEXT.en;
  }

  /**
   * Tell whether an item is a soup.
   *
   * :param item: A menu item.
   * :return: True for a soup.
   */
  static isSoup(item) {
    return item.id === "canh-kho-qua" || /^canh\b/i.test(item.name);
  }

  /**
   * The menu items a question is about: soups, drinks, rice plates, or food.
   *
   * :param text: The normalized message.
   * :return: The items, or null when the question does not name a group.
   */
  static groupItems(text) {
    if (Answers.SOUP.test(text)) {
      return App.MENU.filter((item) => Answers.isSoup(item));
    }
    if (Answers.RICE.test(text)) {
      return App.MENU.filter((item) => item.category === "rice");
    }
    if (Answers.NOT_DRINK.test(text) || Answers.FOOD.test(text)) {
      return App.MENU.filter((item) => item.category !== "drink");
    }
    if (Answers.DRINK.test(text)) {
      return App.MENU.filter((item) => item.category === "drink");
    }
    return null;
  }

  /**
   * One menu item the way it is listed: its name and its price.
   *
   * :param item: The menu item.
   * :return: The line, without the list marker.
   */
  static line(item) {
    return `${item.name} (${App.money(item.price)})`;
  }

  /**
   * The heading for a price question, from what it asks and which items it covers.
   *
   * :param text: The normalized message.
   * :param cheap: True for cheapest, false for most expensive.
   * :param lang: The language code.
   * :return: The heading.
   */
  static rankHeading(text, cheap, lang) {
    const words = Answers.text(lang);
    const food = Answers.NOT_DRINK.test(text) || Answers.FOOD.test(text);
    if (Answers.SOUP.test(text)) {
      return cheap ? words.cheapestSoup : words.dearest;
    }
    if (Answers.RICE.test(text)) {
      return cheap ? words.cheapestRice : words.dearest;
    }
    if (food) {
      return cheap ? words.cheapestFood : words.dearestFood;
    }
    return cheap ? words.cheapest : words.dearest;
  }

  /**
   * The heading for a group listing.
   *
   * :param text: The normalized message.
   * :param count: How many items.
   * :param lang: The language code.
   * :return: The heading.
   */
  static groupHeading(text, count, lang) {
    const words = Answers.text(lang);
    if (Answers.SOUP.test(text)) {
      return count === 1 ? words.soupOne : words.soup;
    }
    if (Answers.RICE.test(text)) {
      return words.rice;
    }
    if (Answers.DRINK.test(text) && !Answers.NOT_DRINK.test(text) && !Answers.FOOD.test(text)) {
      return words.drinks;
    }
    return words.food;
  }

  /**
   * Answer a cheapest or most-expensive question from the menu's prices.
   *
   * :param text: The normalized message.
   * :param lang: The language code.
   * :return: The answer, or null when it is not a price question.
   */
  static ranked(text, lang) {
    const cheap = Answers.CHEAP.test(text);
    const dear = Answers.DEAR.test(text);
    if (!cheap && !dear) {
      return null;
    }
    const items = Answers.groupItems(text) || App.MENU;
    if (!items.length) {
      return {intro: Answers.text(lang).none, items: [], outro: "", lang: lang};
    }
    const price = cheap
      ? Math.min(...items.map((item) => item.price))
      : Math.max(...items.map((item) => item.price));
    return {
      intro: Answers.rankHeading(text, cheap, lang),
      items: items.filter((item) => item.price === price).map((item) => Answers.line(item)),
      outro: "",
      lang: lang,
    };
  }

  /**
   * Tell whether a question asks about a property of the dishes, such as spice, fish
   * sauce or payment, rather than which group of dishes exists.
   *
   * :param text: The normalized message.
   * :return: True when one of the menu's topics matches.
   */
  static property(text) {
    return App.TOPICS.some((topic) => (topic.lists || topic.pageFacts || topic.allergens)
      && App.topicPattern(topic.words).test(text));
  }

  /**
   * Answer a question that asks which soups, drinks, rice plates or dishes there are.
   *
   * :param text: The normalized message.
   * :param lang: The language code.
   * :return: The answer, or null when it names no group.
   */
  static grouped(text, lang) {
    // "Quels plats sont sans sauce de poisson" names food, but it asks about a property.
    // The property answer is the one that lists the right dishes.
    if (Answers.property(text)) {
      return null;
    }
    const items = Answers.groupItems(text);
    if (!items) {
      return null;
    }
    return {
      intro: Answers.groupHeading(text, items.length, lang),
      items: items.map((item) => Answers.line(item)),
      outro: items.length ? "" : Answers.text(lang).none,
      lang: lang,
    };
  }

  /**
   * The dishes in a named list from the menu, without the English gloss.
   *
   * :param name: The list name, such as "notSpicy (không cay)".
   * :param drinks: True to keep drinks.
   * :return: The dish names.
   */
  static names(name, drinks) {
    const list = App.menuLists(false)[name] || [];
    if (drinks) {
      return list;
    }
    const food = new Set(App.MENU.filter((item) => item.category !== "drink").map((item) => item.name));
    return list.filter((dish) => food.has(dish));
  }

  /**
   * Answer one of the menu's set questions: spice, diet, fish sauce, payment, hours,
   * delivery, or who pays what. Null when the question is none of those.
   *
   * :param text: The normalized message.
   * :param lang: The language code.
   * :return: The answer, or null.
   */
  static facts(text, lang) {
    const words = Answers.text(lang);
    const topics = App.TOPICS.filter((topic) => App.topicPattern(topic.words).test(text));
    const keys = new Set(topics.flatMap((topic) => topic.lists || []));
    const pages = new Set(topics.flatMap((topic) => topic.pageFacts || []));
    const items = [];
    let intro = "";
    let outro = "";
    if (keys.has("notSpicy (không cay)") && Answers.NEGATED.test(text)) {
      intro = words.notSpicy;
      items.push(...Answers.names("notSpicy (không cay)", false));
      outro = `${words.onlySpicy}: ${Answers.names("spicy (cay)", false).join(", ")}.`;
    } else if (keys.has("spicy (cay)")) {
      intro = words.spicy;
      items.push(...Answers.names("spicy (cay)", false));
    }
    if (!intro && (keys.has("vegetarianOrVegan (chay)") || keys.has("vegan (thuần chay)"))) {
      const veganOnly = /thuần chay|\bvegan\b|végan|ヴィーガン|비건/i.test(text);
      intro = veganOnly ? words.vegan : words.vegetarian;
      items.push(...Answers.names(veganOnly ? "vegan (thuần chay)" : "vegetarianOrVegan (chay)", false));
    }
    if (!intro && (keys.has("withoutFishSauce (không nước mắm)") || keys.has("withFishSauce (có nước mắm)"))) {
      const free = Answers.NEGATED.test(text);
      intro = free ? words.noFish : words.fish;
      items.push(...Answers.names(free ? "withoutFishSauce (không nước mắm)" : "withFishSauce (có nước mắm)", true));
    }
    if (!intro && pages.has("payment")) {
      return {intro: words.payment, items: [], outro: "", lang: lang};
    }
    if (!intro && pages.has("openingHours")) {
      return {intro: words.hours(App.clock(App.OPEN), App.clock(App.CLOSE), App.clock(App.LAST_ORDER)), items: [], outro: "", lang: lang};
    }
    if (!intro && pages.has("delivery")) {
      const near = App.money(App.DELIVERY_ZONES.near.fee);
      const far = App.money(App.DELIVERY_ZONES.far.fee);
      return {intro: words.delivery(near, far, App.money(App.FREE_DELIVERY_FROM)), items: [], outro: "", lang: lang};
    }
    if (!intro && /mỗi người|each of us|each person|qui paie|chacun|それぞれ|각자|每人/i.test(text)) {
      return Answers.split(lang);
    }
    if (!intro) {
      return null;
    }
    return {intro: intro, items: items, outro: outro, lang: lang};
  }

  /**
   * Who pays what, from the current order. The page's own sums, not the model's.
   *
   * :param lang: The language code.
   * :return: The answer.
   */
  static split(lang) {
    const words = Answers.text(lang);
    const page = App.page;
    if (!page || !page.lines.length) {
      return {intro: words.empty, items: [], outro: "", lang: lang};
    }
    const items = [];
    for (const person of page.people()) {
      const lines = page.lines.filter((line) => line.person === person);
      const detail = lines.map((line) => `${line.quantity} × ${App.findItem(line.id).name}`).join(", ");
      items.push(`${person || "—"}: ${App.money(page.personSubtotal(person))} (${detail})`);
    }
    return {
      intro: words.each,
      items: items,
      outro: `${words.total}: ${App.money(page.subtotal())}. ${words.noDelivery}`,
      lang: lang,
    };
  }

  /**
   * Tell whether a message is asking to change the order, rather than asking a question.
   * A question word or a question mark keeps it a question, so "món nào rẻ nhất" is not
   * read as an order.
   *
   * :param text: The normalized message.
   * :return: True when the visitor is ordering.
   */
  static ordering(text) {
    if (/[?？؟]/.test(text) || App.QUESTION_WORD.test(text)) {
      return false;
    }
    // "1 món rẻ nhất" is a question even with no question word: a number here is the
    // count they want, not an item to add.
    if (Answers.CHEAP.test(text) || Answers.DEAR.test(text)) {
      return false;
    }
    return App.looksLikeOrder(text);
  }

  /**
   * The exact answer for a question the menu can settle, or null when it cannot.
   * An order is left to the assistant, which has to change the cart.
   *
   * :param text: The visitor's message.
   * :return: {intro, items, outro, lang}, or null.
   */
  static reply(text) {
    const value = Answers.normalize(text).trim();
    if (!value || Answers.ordering(value)) {
      return null;
    }
    const lang = Answers.lang(value);
    return Answers.ranked(value, lang) || Answers.grouped(value, lang) || Answers.facts(value, lang);
  }

  /**
   * The answer as Markdown, one item per line.
   *
   * :param content: The answer from reply().
   * :return: The text.
   */
  static markdown(content) {
    const lines = [];
    if (content.intro) {
      lines.push(content.intro);
    }
    for (const item of content.items) {
      lines.push(`- ${item}`);
    }
    if (content.outro) {
      lines.push("", content.outro);
    }
    return lines.join("\n").trim();
  }

  /**
   * The text of one chat message.
   *
   * :param message: A message from the runtime's request.
   * :return: The text.
   */
  static textOf(message) {
    const content = message && message.content;
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      return content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("\n");
    }
    return "";
  }

  /**
   * An exact answer for the runtime's request, when its latest message is a question
   * the menu can settle. Tool follow-ups are left to the model.
   *
   * :param request: The chat-completions body.
   * :return: {kind: "reply", text}, or null.
   */
  static settle(request) {
    const list = request && request.messages || [];
    const last = list[list.length - 1];
    if (!last || last.role !== "user") {
      return null;
    }
    const content = Answers.reply(Answers.textOf(last));
    if (!content) {
      return null;
    }
    return {kind: "reply", text: Answers.markdown(content)};
  }
}
