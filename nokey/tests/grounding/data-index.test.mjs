// Checks the Data_Index: the lists NoKey finds in Site_Data and their names, newer lists
// replacing older ones, field kinds and amount fields, the limits, record names, known
// numbers, listsIn() and summary(). The fixtures copy the shapes of the Demo_Site's and
// the Example_Sites' state.
// Run: npm test, or node --test "nokey/tests/**/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { DataIndex } from "../../src/grounding/data-index.js";
import { RecordFields } from "../../src/grounding/record-fields.js";

/**
 * Format đồng as the Demo_Site's page does, with a no-break space before ₫.
 *
 * :param value: The amount in đồng.
 * :return: The formatted amount, such as "45.000 ₫".
 */
function dong(value) {
  return new Intl.NumberFormat("vi-VN", {style: "currency", currency: "VND"}).format(value);
}

/**
 * The Demo_Site's menu, one record per item, as get_restaurant_state returns it.
 */
const MENU = [
  ["suon", "Cơm tấm sườn", 45000, "rice", false, "Contains pork"],
  ["suon-bi-cha", "Cơm tấm sườn bì chả", 60000, "rice", false, "Contains pork"],
  ["suon-sa-ot", "Cơm tấm sườn sả ớt", 50000, "rice", true, "Contains pork"],
  ["ga-nuong", "Cơm tấm gà nướng", 50000, "rice", false, "Contains chicken"],
  ["chay", "Cơm tấm chay", 40000, "rice", false, "Vegan · No fish sauce"],
  ["trung-op-la", "Trứng ốp la", 8000, "side", false, "Vegetarian"],
  ["canh-kho-qua", "Canh khổ qua", 20000, "side", false, "Contains pork"],
  ["tra-da", "Trà đá", 3000, "drink", false, "Vegan"],
  ["ca-phe-sua-da", "Cà phê sữa đá", 20000, "drink", false, "Vegetarian"],
].map(([id, name, price, category, spicy, dietary]) => ({id, name, price: dong(price), category, spicy, dietary}));

/**
 * The guesthouse's rooms, as its get_guesthouse_state returns them, with fewer fields.
 */
const ROOMS = [
  ["harbor-view", "Harbor View Room", 2, "$145.00", "$175.00", "No pets, but assistance dogs are welcome."],
  ["lantern", "Lantern Room", 3, "$125.00", "$150.00", "No pets, but assistance dogs are welcome."],
  ["garden", "Garden Room", 2, "$135.00", "$160.00", "Dogs welcome."],
  ["net-loft", "Net Loft Suite", 4, "$210.00", "$250.00", "No pets, but assistance dogs are welcome."],
].map(([id, name, sleeps, night, weekend, pets]) => ({id, name, sleeps, rates: `${night} a night, ${weekend} on Friday and Saturday nights`, pets}));

/**
 * The Demo_Site's state with a cart, as get_restaurant_state returns it.
 *
 * :return: The state.
 */
function restaurantState() {
  return {
    vietnamNow: {date: "2026-12-27", day: "Sunday", time: "11:30"},
    hours: {open: "06:00", lastPickupOrDelivery: "21:00", prepMinutes: 20},
    menu: MENU,
    delivery: {zones: {near: {label: "Under 2 km", fee: dong(15000)}}, freeFrom: dong(300000)},
    pageFacts: {
      prices: {text: "Prices include VAT.", links: []},
      addressAndPhone: {text: "12 Nguyễn Trãi, Quận 1.", links: [{text: "Map", href: "https://maps.example.com/co-ba"}]},
    },
    cart: {
      version: 2,
      lines: [
        {id: "suon", name: "Cơm tấm sườn", person: "An", quantity: 1, lineTotal: dong(45000)},
        {id: "tra-da", name: "Trà đá", person: "An", quantity: 1, lineTotal: dong(3000)},
      ],
      people: [{person: "An", subtotal: dong(48000)}],
      subtotal: dong(48000),
    },
    latestOrder: null,
  };
}

/**
 * Give the fields of a list of records, as a new index finds them.
 *
 * :param records: The records.
 * :return: The list's fields.
 */
function fieldsOf(records) {
  return new DataIndex().listsIn({items: records})[0].fields;
}

/**
 * Make a value whose lists are named by a prefix and a number, each with one record.
 *
 * :param prefix: The start of each list's name.
 * :param count: How many lists.
 * :return: The value.
 */
function namedLists(prefix, count) {
  return Object.fromEntries(Array.from({length: count}, (_, index) => [`${prefix}${index}`, [{n: index}]]));
}

test("add indexes the Demo_Site's state, with the design's menu list", () => {
  const index = new DataIndex();
  const lists = index.add("website_get_restaurant_state", JSON.stringify(restaurantState()));
  assert.deepEqual(lists.map((list) => list.name), ["menu", "cart.lines", "cart.people", "pageFacts.addressAndPhone.links"]);
  assert.deepEqual(index.lists(), lists);
  const menu = index.list("menu");
  assert.equal(menu.name, "menu");
  assert.equal(menu.source, "website_get_restaurant_state");
  assert.deepEqual(menu.records, MENU);
  assert.deepEqual(menu.fields, [
    {name: "id", kind: "text"},
    {name: "name", kind: "text"},
    {name: "price", kind: "number"},
    {name: "category", kind: "choice", values: ["rice", "side", "drink"]},
    {name: "spicy", kind: "boolean"},
    {name: "dietary", kind: "choice", values: ["Contains pork", "Contains chicken", "Vegan · No fish sauce", "Vegetarian", "Vegan"]},
  ]);
  assert.deepEqual(menu.records.map((record) => RecordFields.value(record, menu.fields[2])), [45000, 60000, 50000, 50000, 40000, 8000, 20000, 3000, 20000]);
  assert.equal(index.list("delivery.zones"), null);
});

test("list names leave out the wrapper keys, and a list at the top takes its source's name", () => {
  const index = new DataIndex();
  const value = {
    ok: true,
    result: {
      data: {rooms: [{name: "Garden Room"}]},
      cart: {lines: [{name: "Trà đá"}]},
      days: [[{date: "2026-12-28"}], [{date: "2026-12-29"}]],
      mixed: [{extras: [{name: "Parking space"}]}, "and more"],
    },
  };
  assert.deepEqual(index.listsIn(value, "website_get_state").map((list) => list.name), ["rooms", "cart.lines", "days.0", "days.1", "mixed.0.extras"]);
  for (const top of [[{name: "Seal Rocks Cruise"}], {result: [{name: "Seal Rocks Cruise"}]}, {data: {result: [{name: "Seal Rocks Cruise"}]}}]) {
    assert.deepEqual(index.listsIn(top, "website_list_tours").map((list) => list.name), ["website_list_tours"]);
  }
  assert.deepEqual(index.listsIn([{name: "Seal Rocks Cruise"}]).map((list) => list.name), ["records"]);
});

test("objects and arrays inside a record are fields of the record, not lists", () => {
  const tour = {
    name: "Seal Rocks Cruise",
    times: [{time: "10:00", startsAt: "10:00 am"}, {time: "14:00", startsAt: "2:00 pm"}],
    highlights: ["Grey seals", "Binoculars on board"],
    prices: {adult: "$38.00", child: "$22.00"},
    minAge: 0,
  };
  const lists = new DataIndex().listsIn({tours: [tour]}, "website_get_tours_state");
  assert.deepEqual(lists.map((list) => list.name), ["tours"]);
  assert.deepEqual(lists[0].records, [{
    name: "Seal Rocks Cruise",
    times: "time: 10:00, startsAt: 10:00 am; time: 14:00, startsAt: 2:00 pm",
    highlights: "Grey seals, Binoculars on board",
    "prices.adult": "$38.00",
    "prices.child": "$22.00",
    minAge: 0,
  }]);
});

test("a newer list replaces the older one of the same name, and an empty array removes it", () => {
  const index = new DataIndex();
  index.add("website_get_guesthouse_state", {rooms: [{name: "Harbor View Room"}, {name: "Garden Room"}], extras: [{name: "Parking space"}]});
  index.add("website_find_rooms", {result: {rooms: [{name: "Garden Room"}]}});
  assert.deepEqual(index.lists().map((list) => [list.name, list.source, list.records.length]), [
    ["extras", "website_get_guesthouse_state", 1],
    ["rooms", "website_find_rooms", 1],
  ]);
  index.add("website_find_rooms", {rooms: [], data: {rooms: [{name: "Lantern Room"}]}});
  assert.deepEqual(index.list("rooms").records, [{name: "Lantern Room"}]);
  index.add("website_find_rooms", {result: {rooms: []}});
  assert.equal(index.list("rooms"), null);
  assert.deepEqual(index.lists().map((list) => list.name), ["extras"]);
  // Of two lists with one name in a value, the later one stands.
  const lists = index.add("website_get_menu", {menu: [{name: "Cơm tấm sườn"}], data: {menu: [{name: "Trà đá"}]}});
  assert.deepEqual(lists.map((list) => list.records), [[{name: "Trà đá"}]]);
});

test("a field's kind comes from its present values", () => {
  const fields = fieldsOf([
    {name: "Harbor View Room", sleeps: 2, price: "$145.00", petFriendly: false, view: "Harbor", note: null, extra: "$5.00"},
    {name: "Lantern Room", sleeps: "3", price: "$1,250.00", petFriendly: true, note: "  ", extra: "Ask us"},
    {name: "Garden Room", sleeps: 2, price: "125", petFriendly: null, view: "Garden", extra: true},
  ]);
  assert.deepEqual(fields, [
    {name: "name", kind: "choice", values: ["Harbor View Room", "Lantern Room", "Garden Room"]},
    {name: "sleeps", kind: "number"},
    {name: "price", kind: "number"},
    {name: "petFriendly", kind: "boolean"},
    {name: "view", kind: "choice", values: ["Harbor", "Garden"]},
    {name: "extra", kind: "choice", values: ["$5.00", "Ask us", "true"]},
  ]);
  const letters = [..."abcdefghi"];
  assert.equal(fieldsOf(letters.slice(0, 8).map((code) => ({code})))[0].kind, "choice");
  assert.equal(fieldsOf(letters.map((code) => ({code})))[0].kind, "text");
  assert.equal(fieldsOf([{note: "x".repeat(60)}])[0].kind, "choice");
  assert.equal(fieldsOf([{note: "x".repeat(61)}])[0].kind, "text");
});

test("money in a text gives amount fields when at least 80 percent of the records hold some", () => {
  const tours = (holding, total) => Array.from({length: total}, (_, index) => ({
    id: `tour-${index}`,
    fares: index < holding ? `Adults $${38 + index}.00, children $22.00` : "Ask at the kiosk",
  }));
  const at80 = new DataIndex().listsIn({tours: tours(80, 100)})[0];
  const amounts = at80.fields.filter((field) => field.from !== undefined);
  assert.deepEqual(amounts, [
    {name: "fares.amount1", kind: "number", from: "fares", position: 1},
    {name: "fares.amount2", kind: "number", from: "fares", position: 2},
  ]);
  assert.deepEqual(amounts.map((field) => RecordFields.value(at80.records[1], field)), [39, 22]);
  assert.deepEqual(amounts.map((field) => RecordFields.value(at80.records[99], field)), [null, null]);
  assert.deepEqual(fieldsOf(tours(79, 100)).filter((field) => field.from !== undefined), []);
  // The guesthouse's rates, the first three amounts of a text, and a price alone.
  const rooms = new DataIndex().listsIn({rooms: ROOMS})[0];
  const rates = rooms.fields.filter((field) => field.from === "rates");
  assert.deepEqual(rooms.records.map((record) => rates.map((field) => RecordFields.value(record, field))), [[145, 175], [125, 150], [135, 160], [210, 250]]);
  assert.deepEqual(fieldsOf([{fares: "Mon $10, Tue $11, Wed $12, Thu $13"}]).map((field) => field.name), ["fares", "fares.amount1", "fares.amount2", "fares.amount3"]);
  assert.deepEqual(fieldsOf([{price: "$12.50"}, {price: "$9.00"}]), [{name: "price", kind: "number"}]);
});

test("the index keeps at most 12 lists, 200 records and 40 fields", () => {
  assert.deepEqual([DataIndex.MAX_LISTS, DataIndex.MAX_RECORDS, DataIndex.MAX_FIELDS], [12, 200, 40]);
  // A value brings its shallowest lists first, then in its order.
  const value = {deep: {inner: [{n: 0}]}, ...namedLists("list", 12)};
  assert.deepEqual(new DataIndex().listsIn(value).map((list) => list.name), Object.keys(namedLists("list", 12)));
  // The index drops the oldest add's lists first, the last of them first.
  const index = new DataIndex();
  index.add("first", namedLists("first", 10));
  index.add("second", namedLists("second", 5));
  assert.deepEqual(index.lists().map((list) => list.name), [...Object.keys(namedLists("first", 7)), ...Object.keys(namedLists("second", 5))]);
  const seats = new DataIndex().listsIn({seats: Array.from({length: 250}, (_, number) => ({id: `seat-${number}`}))})[0];
  assert.equal(seats.records.length, 200);
  assert.deepEqual([seats.records[0], seats.records[199]], [{id: "seat-0"}, {id: "seat-199"}]);
  const wide = Object.fromEntries(Array.from({length: 45}, (_, number) => [`field${number}`, number]));
  assert.deepEqual(fieldsOf([wide]).map((field) => field.name), Object.keys(wide).slice(0, 40));
  // Amount fields come after the own fields, while there is room.
  const priced = {...Object.fromEntries(Object.entries(wide).slice(0, 39)), field0: "$1.00 or $2.00"};
  assert.deepEqual(fieldsOf([priced]).slice(37).map((field) => field.name), ["field37", "field38", "field0.amount1"]);
});

test("record names come from name, then title, label or id, and recordsNamed finds them", () => {
  const index = new DataIndex();
  index.add("website_get_state", {
    rooms: [{id: "garden", name: "Garden Room"}, {id: "loft", name: "  "}, {label: "Lantern Room ", id: "lantern"}],
    pages: [{title: "House rules", label: "Rules"}, {id: 7}, {id: "faq"}],
    extras: [{name: "Garden Room", price: "$10.00"}],
  });
  assert.deepEqual(index.recordNames(), ["Garden Room", "loft", "Lantern Room", "House rules", "faq"]);
  assert.deepEqual(index.recordsNamed("Garden Room"), [
    {list: "rooms", record: {id: "garden", name: "Garden Room"}},
    {list: "extras", record: {name: "Garden Room", price: "$10.00"}},
  ]);
  assert.deepEqual(index.recordsNamed("Lantern Room"), [{list: "rooms", record: {label: "Lantern Room ", id: "lantern"}}]);
  assert.deepEqual(index.recordsNamed("Rules"), []);
});

test("knownNumbers holds every number of every value added, in lists or not", () => {
  const index = new DataIndex();
  index.add("website_get_guesthouse_state", {checkIn: "15:00", rooms: ROOMS, cleaningFeeCents: 3000});
  // These rooms replace the others, and the last of them is past the 200 records.
  index.add("website_find_rooms", {rooms: Array.from({length: 201}, (_, number) => ({name: `Room ${number}`, floor: 1000 + number}))});
  index.add("website_note", "Tax 2,50 € per guest.");
  const known = index.knownNumbers();
  for (const number of [15, 0, 145, 175, 250, 3000, 2, 200, 1200, 2.5]) {
    assert.ok(known.has(number), String(number));
  }
  assert.equal(known.has(999), false);
  known.add(999);
  assert.equal(index.knownNumbers().has(999), false);
});

test("listsIn finds the lists add() takes, and changes nothing", () => {
  const index = new DataIndex();
  const text = JSON.stringify({result: restaurantState()});
  const found = index.listsIn(text, "website_get_restaurant_state");
  assert.equal(index.isEmpty(), true);
  assert.equal(index.knownNumbers().size, 0);
  assert.deepEqual(index.add("website_get_restaurant_state", text), found);
  assert.deepEqual(index.listsIn(text, "website_get_restaurant_state"), found);
  assert.deepEqual(index.listsIn("Your order is placed.", "website_place_demo_order"), []);
  assert.deepEqual(index.listsIn("{not JSON", "website_place_demo_order"), []);
  // Numbers alone do not make a list.
  const numbersOnly = new DataIndex();
  numbersOnly.add("website_place_demo_order", "Order 12 placed: 48.000 ₫.");
  assert.equal(numbersOnly.isEmpty(), true);
  assert.ok(numbersOnly.knownNumbers().has(48000));
});

test("summary describes the lists in brief, as plain JSON", () => {
  const index = new DataIndex();
  assert.deepEqual(index.summary(), {lists: [], knownNumbers: 0});
  index.add("website_get_guesthouse_state", {data: {rooms: ROOMS}});
  const summary = index.summary();
  assert.deepEqual(summary, {
    lists: [{
      name: "rooms",
      source: "website_get_guesthouse_state",
      records: 4,
      fields: ["id: choice", "name: choice", "sleeps: number", "rates: choice", "pets: choice", "rates.amount1: number", "rates.amount2: number"],
    }],
    knownNumbers: 11,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary);
});
