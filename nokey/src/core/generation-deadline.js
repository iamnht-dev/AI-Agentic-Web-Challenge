// Bound a generation even if the worker never acknowledges interruptGenerate().
import { Language } from "../prompt/language.js";
import { TurnClock } from "./turn-clock.js";

export class GenerationDeadline {
  constructor({startedAt, now, stop, timers = globalThis}) {
    this.now = now;
    this.end = Number.isFinite(startedAt) ? startedAt + TurnClock.BUDGET_MS : now() + TurnClock.BUDGET_MS;
    this.stop = stop;
    this.timers = timers;
    this.reason = null;
    this.active = null;
    this.closed = new Promise(resolve => { this.resolve = resolve; });
    this.timer = timers.setTimeout(() => this.cancel("timeout"), Math.max(0, this.end - now()));
  }

  cancel(reason = "cancelled") {
    if (this.reason) return;
    this.reason = reason;
    try { if (this.active) this.stop(this.active, reason); }
    catch (error) { this.stopError = String(error?.message ?? error); }
    finally { this.resolve(); }
  }

  async generate(generate, engine, messages, schema, onRaw) {
    if (this.now() >= this.end) this.cancel("timeout");
    if (this.reason) throw new Error("Generation stopped");
    this.active = engine;
    const result = await this.wait(() => generate(engine, messages, schema, raw => { if (!this.reason) onRaw?.(raw); }));
    if (this.now() >= this.end) this.cancel("timeout");
    if (this.reason) throw new Error("Generation stopped");
    this.active = null;
    return result;
  }

  async wait(task) {
    if (this.now() >= this.end) this.cancel("timeout");
    if (this.reason) throw new Error("Generation stopped");
    const pending = Promise.resolve().then(() => {
      if (this.reason) throw new Error("Generation stopped");
      return task();
    });
    const value = await Promise.race([pending, this.closed.then(() => { throw new Error("Generation stopped"); })]);
    if (this.now() >= this.end) this.cancel("timeout");
    if (this.reason) throw new Error("Generation stopped");
    return value;
  }

  dispose() { this.timers.clearTimeout(this.timer); }

  static timeoutText(visitor) {
    return ({
      Vietnamese: "Mình chưa xác nhận được kết quả trong thời gian cho phép. Hãy kiểm tra trạng thái trên trang trước khi thử lại.",
      French: "Je ne peux pas confirmer le résultat dans le délai prévu. Vérifiez l’état sur la page avant de réessayer.",
      Japanese: "制限時間内に結果を確認できませんでした。再試行する前にページの状態を確認してください。",
    })[Language.detect(visitor)] || "I could not confirm the result within the time limit. Check the state on the page before trying again.";
  }
}
