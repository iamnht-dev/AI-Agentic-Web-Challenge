// Checks nokey-prime.json: the system prompt and tools the runtime sends with a
// visitor's first message. NoKey reads them on the page's first load, before the visitor
// types, so the first answer does not wait for the model to read the instructions.
//
// Run: node --test "com-tam_agentified/tests/*.test.mjs"
// After changing the network, the instructions or a site action, rewrite the file:
//   NOKEY_WRITE_PRIME=1 node --test com-tam_agentified/tests/nokey-prime.test.mjs
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { StubOption } from "./stub_option.mjs";
import { ScriptedModel } from "./scripted_model.mjs";

const NETWORK_NAME = "com_tam_co_ba";
const BASE = "http://localhost:8080";
const PRIME = new URL("../nokey-prime.json", import.meta.url);

globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
globalThis.Option = StubOption;
const { registerActions } = await import("../site-actions.js");

/**
 * Run the front agent once, as the runtime does for a visitor's first message, and
 * return what it sent the model.
 *
 * :return: {system, tools}.
 */
async function firstRequest() {
  const config = JSON.parse(await readFile(new URL(`../${NETWORK_NAME}.network.json`, import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
  const network = new AgentNetwork(config, NETWORK_NAME);
  const registry = new ActionRegistry();
  await registerActions({
    register: registry.register.bind(registry, {base: BASE, network: NETWORK_NAME}),
  });
  const model = new ScriptedModel([{text: "Ready."}]);
  const ctx = {
    network: network,
    manifest: manifest,
    actions: registry,
    baseOrigin: BASE,
    displayOrigin: new URL(BASE).host,
    trace: new TraceBus(),
    isTop: true,
    frontMan: network.findFrontMan(),
    history: [],
    llm: model,
    confirmWebsiteActions: async () => true,
  };
  await runAgent(ctx, ctx.frontMan, "Hello", null, []);
  const sent = model.calls[0];
  return {
    system: sent.messages[0].content,
    tools: sent.tools,
  };
}

test("nokey-prime.json holds the runtime's first system prompt and tools", async () => {
  const expected = await firstRequest();
  const text = `${JSON.stringify({version: 1, ...expected}, null, 2)}\n`;
  if (process.env.NOKEY_WRITE_PRIME === "1") {
    await writeFile(PRIME, text, "utf8");
  }
  let published = null;
  try {
    published = await readFile(PRIME, "utf8");
  } catch {
    // Reported below.
  }
  assert.equal(published, text, "nokey-prime.json is out of date. Rewrite it with NOKEY_WRITE_PRIME=1 (see the top of this file).");
});
