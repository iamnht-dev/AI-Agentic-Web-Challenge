// Fault injection for the local demo. Not an accuracy or performance benchmark.
import assert from "node:assert/strict";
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
try {
  served = await serve([site]);
  driver = await ChatDriver.launch({chat, profile: RUN_PATHS.profile});
  await driver.open(site);
  await driver.page.page.evaluate(async () => {
    const {GenerationDeadline} = await import("./nokey/src/core/generation-deadline.js");
    const original = GenerationDeadline.prototype.generate;
    let inject = true;
    GenerationDeadline.prototype.generate = function(generate, ...rest) {
      if (inject) {
        inject = false;
        this.end = performance.now() + 1000;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.cancel("timeout"), 1000);
        return original.call(this, () => new Promise(() => {}), ...rest);
      }
      return original.call(this, generate, ...rest);
    };
  });
  const timedOut = await driver.ask({id: "injected", kind: "rule", message: "Xin chào"});
  assert.ok(timedOut.steps.some(s => s.guard === "turn-timeout"), "injected hang must reach local deadline");
  assert.match(timedOut.reply, /chưa xác nhận/);
  assert.equal(timedOut.steps.some(s => s.kind === "calls"), false);
  const recovered = await driver.ask({id: "after-recovery", kind: "rule", message: "Xin chào"});
  assert.ok(recovered.steps.some(s => s.kind === "reply"), "new request must run real inference after recovery");
  assert.equal(recovered.steps.some(s => s.guard === "turn-timeout"), false);
  assert.ok(recovered.reply.length > 0);
  assert.equal(recovered.timedOut, false);
  const record = {kind: "fault-injection", source: await sourceSnapshot(RUN_PATHS.root),
    injected: {reply: timedOut.reply, seconds: timedOut.seconds},
    recovered: {reply: recovered.reply, seconds: recovered.seconds}, passed: true};
  await mkdir(path.join(RUN_PATHS.root, "eval", "work"), {recursive: true});
  await writeFile(path.join(RUN_PATHS.root, "eval", "work", "recovery-probe.json"), JSON.stringify(record, null, 2));
  console.log(JSON.stringify(record));
} finally { await driver?.close(); await served?.stop(); }
