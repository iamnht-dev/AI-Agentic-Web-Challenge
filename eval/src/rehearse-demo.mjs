// Rehearse simulated ordering through the actual chat; never substitutes model answers.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ChatDriver } from "./chat-driver.mjs";
import { readSites } from "./prepare.mjs";
import { RUN_PATHS } from "./run.mjs";
import { serve } from "./serve.mjs";
import { sourceSnapshot } from "./source-snapshot.mjs";
const {chat, sites} = await readSites(RUN_PATHS.sites);
const site = sites.find(s => s.id === "com-tam");
let served, driver;
const stages = [];
try {
  served = await serve([site]);
  driver = await ChatDriver.launch({chat, profile: RUN_PATHS.profile});
  await driver.open(site);
  let confirmed = 0, declined = 0;
  const click = driver.page.click.bind(driver.page), decline = driver.page.decline.bind(driver.page);
  driver.page.click = async selector => { const ok = await click(selector); if (ok && selector === chat.confirm) confirmed++; return ok; };
  driver.page.decline = async () => { const ok = await decline(); if (ok) declined++; return ok; };
  const state = () => driver.page.page.evaluate(async () => {
    const {App} = await import("./js/app.js"); return App.page.getState();
  });
  const ask = async (id, kind, message, check) => {
    driver.asking = id;
    let turn;
    try {
      const asked = await driver.turn(message, kind === "act");
      turn = {...asked, steps: await driver.page.stepsFrom(asked.fromStep)};
    } finally { driver.asking = null; }
    const actual = await state();
    const passed = !turn.timedOut && !turn.steps.some(s => s.guard === "turn-timeout") && check(actual, turn);
    stages.push({id, message, passed, seconds: turn.seconds, reply: turn.reply, state: actual.cart, latestOrder: actual.latestOrder});
    console.log(`${id}: ${passed ? "PASS" : "FAIL"} (${turn.seconds} s)`);
    return actual;
  };
  const group = await ask("group-cart", "act", "A sườn bì chả for Minh, a vegetarian plate for Lan and 2 iced teas for Huy", actual => {
    const rows = actual.cart.lines;
    return rows.length === 3 && rows.some(r => r.person === "Minh" && r.id === "suon-bi-cha" && r.quantity === 1)
      && rows.some(r => r.person === "Lan" && r.id === "chay" && r.quantity === 1) && rows.some(r => r.person === "Huy" && r.id === "tra-da" && r.quantity === 2);
  });
  await ask("split-bill", "follow-up", "How much does each person pay?", (_, turn) => {
    const lines = turn.reply.split(/\r?\n/);
    return [["Minh", /(?:^|[^\d])60[.,]000(?!\d)/], ["Lan", /(?:^|[^\d])40[.,]000(?!\d)/], ["Huy", /(?:^|[^\d])6[.,]000(?!\d)/]]
      .every(([person, amount]) => lines.some(line => line.includes(person) && amount.test(line)
        && ["Minh", "Lan", "Huy"].filter(name => line.includes(name)).length === 1));
  });
  const order = "Place a demo pickup order for tomorrow at 12:00. My name is Linh.";
  await ask("decline-review", "rule", order, actual => declined > 0 && actual.latestOrder === null
    && JSON.stringify(actual.cart) === JSON.stringify(group.cart));
  await ask("confirm-review", "act", "Please try placing the demo pickup order again for tomorrow at 12:00, name Linh. Show me the review.", (actual, turn) => confirmed > 0 && actual.latestOrder?.orderId?.startsWith("DEMO-")
    && actual.latestOrder.day === "tomorrow" && actual.latestOrder.when.includes("12:00")
    && actual.latestOrder.name === "Linh" && actual.latestOrder.fulfillment === "pickup"
    && (turn.reply.match(/DEMO-\d+/g) || []).every(code => code === actual.latestOrder.orderId));
  const record = {kind: "demo-rehearsal", flow: "continuous-chat", recordedAt: new Date().toISOString(), source: await sourceSnapshot(RUN_PATHS.root), stages,
    confirmed, declined, passed: stages.every(stage => stage.passed)};
  await mkdir(path.join(RUN_PATHS.root, "eval", "work"), {recursive: true});
  await writeFile(path.join(RUN_PATHS.root, "eval", "work", "demo-rehearsal.json"), JSON.stringify(record, null, 2));
  if (!record.passed) process.exitCode = 1;
} finally { await driver?.close(); await served?.stop(); }
