// Reads the machine a run of the Evaluation_Harness starts on, as Requirement 8.9 asks:
// the GPU's load, temperature and memory from nvidia-smi, the power state from Windows'
// Win32_Battery, and the NoKey version from git. A GPU load above 20 percent marks the
// run's times as unreliable (Requirement 8.10).
//
// Usage:
//   import { Machine } from "./machine.mjs";
//   const machine = await Machine.read();   what run.mjs records before it opens a page
//   node eval/src/machine.mjs               prints the same reading as JSON
//
// The GPU is sampled 5 times, a second apart, because its load jumps by several points from
// one second to the next: an earlier check on the Reference_Laptop read 15, 23 and 19 percent
// in three seconds. The reading keeps the middle value of the samples. One spike, up or down,
// cannot move it, so the same machine gets the same verdict from one run to the next. The
// highest sample would let a single spike mark the times unreliable.
//
// A command that fails never stops the reading. Its value is null, or "unknown" for the power
// state, and a note says why. The times count as reliable only when nvidia-smi measured a load
// of at most 20 percent and external power is confirmed. Unknown power or load cannot
// establish comparable timing conditions.
//
// Commands run through Machine.execute, without a shell. Tests pass their own runner and
// platform, so they never start nvidia-smi, PowerShell or git, and pass on any machine.
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * The machine a run starts on: its GPU, its power state and the NoKey version.
 */
export class Machine {
  /**
   * The repository: the folder that holds eval/. git reads the NoKey version here, wherever
   * the run starts from.
   */
  static ROOT = fileURLToPath(new URL("../..", import.meta.url));

  /**
   * Above this GPU load, in percent, the run's times are unreliable (Requirement 8.10).
   */
  static MAX_LOAD_PERCENT = 20;

  /**
   * How many times a reading samples the GPU, and the wait between two samples: about
   * 5 seconds in all.
   */
  static SAMPLES = 5;
  static GAP_MS = 1000;

  /**
   * How long a command may run before it counts as failed. PowerShell can take a few
   * seconds to start after the machine boots, and a stuck driver can hang nvidia-smi.
   */
  static TIMEOUT_MS = 15000;

  /**
   * The nvidia-smi arguments: one line per GPU, without units. The name comes last, so a
   * comma in it cannot shift the numbers.
   */
  static GPU_ARGS = ["--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total,name", "--format=csv,noheader,nounits"];

  /**
   * The PowerShell arguments: the BatteryStatus code of each battery, one per line, and
   * nothing when the machine has none. -ErrorAction Stop makes a failed query exit with 1,
   * where PowerShell would print the error and still exit with 0.
   */
  static POWER_ARGS = ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop).BatteryStatus"];

  /**
   * The git arguments for the NoKey version: the full hash of the commit checked out.
   */
  static COMMIT_ARGS = ["rev-parse", "HEAD"];

  /**
   * The power state each BatteryStatus code of Win32_Battery stands for, from Microsoft's
   * documentation of the class. Only the codes that say where the power comes from have one:
   * - 1, "Other", is documented as a battery discharging: on battery.
   * - 2, "Unknown", is documented as having AC power, charging or not: plugged in.
   * - 6 to 9, "Charging" with or without a charge level: a battery charges only from outside
   *   power, so plugged in.
   * 3 "Fully Charged", 4 "Low", 5 "Critical" and 11 "Partially Charged" give the charge and
   * not its source. 10 "Undefined" means no battery in DMI, which Windows shows by listing
   * none, so it should not appear. These codes, and any other, leave the state unknown.
   */
  static POWER_STATES = new Map([[1, "on battery"], [2, "plugged in"], [6, "plugged in"], [7, "plugged in"], [8, "plugged in"], [9, "plugged in"]]);

  /**
   * Read the machine.
   *
   * :param options: {run, platform, samples, gapMs, cwd}, all optional.
   *   - run(file, args, {cwd}) returns what a command prints, or rejects as execFile does;
   *     Machine.execute by default.
   *   - platform is process.platform by default. The power state is read only on "win32".
   *   - samples, at least 1, and gapMs default to SAMPLES and GAP_MS.
   *   - cwd is the folder git reads the commit in: ROOT by default.
   * :return: {commit, power, gpu, timesReliable, notes}:
   *   - commit: the full hash of the commit checked out, or null;
   *   - power: "plugged in", "on battery" or "unknown";
   *   - gpu: {name, loadPercent, temperatureC, memoryMB, memoryTotalMB, loadSamples}, as
   *     readGpu() returns it, or null when nvidia-smi gave no reading;
   *   - timesReliable: true only with known external power and GPU load at most MAX_LOAD_PERCENT;
   *   - notes: one sentence for each value it could not read, and for a load above the limit.
   */
  static async read({run = Machine.execute, platform = process.platform, samples = Machine.SAMPLES, gapMs = Machine.GAP_MS, cwd = Machine.ROOT} = {}) {
    const notes = [];
    const gpu = await Machine.readGpu(run, samples, gapMs, notes);
    const gpuIdle = Machine.timesReliable(gpu);
    if (gpu !== null && gpu.loadPercent === null) {
      notes.push("nvidia-smi gave no load for the GPU.");
    } else if (gpu !== null && !gpuIdle) {
      notes.push(`The GPU's load, ${gpu.loadPercent} %, is above ${Machine.MAX_LOAD_PERCENT} %.`);
    }
    const power = await Machine.readPower(run, platform, notes);
    const timesReliable = gpuIdle && power === "plugged in";
    if (power === "on battery") notes.push("The machine is on battery; power limits can affect inference times.");
    const commit = await Machine.readCommit(run, cwd, notes);
    return {commit, power, gpu, timesReliable, notes};
  }

  /**
   * Whether a run's times can stand next to other runs' (Requirement 8.10).
   *
   * :param gpu: The GPU as readGpu() returns it, or null.
   * :return: True when nvidia-smi measured a load of at most MAX_LOAD_PERCENT. A load above
   *   it, or no load at all, makes the times unreliable.
   */
  static timesReliable(gpu) {
    return typeof gpu?.loadPercent === "number" && gpu.loadPercent <= Machine.MAX_LOAD_PERCENT;
  }

  /**
   * Sample the GPU with nvidia-smi, waiting gapMs between two samples, and stop at the first
   * failure.
   *
   * :param run: The command runner, as read() takes it.
   * :param samples: How many samples to take, at least 1.
   * :param gapMs: The wait between two samples, in milliseconds.
   * :param notes: The reading's notes, which get one when nvidia-smi fails.
   * :return: The GPU as summary() gives it, from the samples taken before any failure. With
   *   several GPUs, the one with the highest load, since nothing tells which one Chrome
   *   uses. Null when no sample was read.
   */
  static async readGpu(run, samples, gapMs, notes) {
    const sampled = [];
    for (let sample = 1; sample <= samples; sample += 1) {
      if (sample > 1) {
        await sleep(gapMs);
      }
      let gpus;
      try {
        gpus = Machine.parseGpus(await run("nvidia-smi", Machine.GPU_ARGS, {}));
      } catch (error) {
        const after = sampled.length > 0 ? ` after ${sampled.length} of ${samples} samples` : "";
        notes.push(`nvidia-smi failed${after}: ${Machine.failure(error)}.`);
        break;
      }
      if (gpus.length === 0) {
        notes.push("nvidia-smi listed no GPU.");
        break;
      }
      sampled.push(gpus);
    }
    if (sampled.length === 0) {
      return null;
    }
    // One summary per GPU, in nvidia-smi's order, from that GPU's line in each sample.
    const summaries = sampled[0].map((_, index) => Machine.summary(sampled.map((gpus) => gpus[index]).filter(Boolean)));
    return summaries.reduce((busiest, gpu) => ((gpu.loadPercent ?? -1) > (busiest.loadPercent ?? -1) ? gpu : busiest));
  }

  /**
   * One GPU's samples as one reading.
   *
   * :param readings: The GPU's samples, as parseGpus() gives them, at least one.
   * :return: {name, loadPercent, temperatureC, memoryMB, memoryTotalMB, loadSamples}. Each
   *   number is the middle of the samples' values, null when nvidia-smi gave none, and
   *   loadSamples lists the samples' loads in order.
   */
  static summary(readings) {
    const middle = (field) => Machine.middle(readings.map((reading) => reading[field]));
    return {
      name: readings[0].name,
      loadPercent: middle("loadPercent"),
      temperatureC: middle("temperatureC"),
      memoryMB: middle("memoryMB"),
      memoryTotalMB: middle("memoryTotalMB"),
      loadSamples: readings.map((reading) => reading.loadPercent),
    };
  }

  /**
   * The GPUs in nvidia-smi's output for GPU_ARGS, with or without units.
   *
   * :param output: One line per GPU: load, temperature, memory used, memory total and name,
   *   such as "35, 56.53, 1009, 4096, NVIDIA GeForce RTX 3050 Laptop GPU" or, with units,
   *   "35 %, 56.53, 1009 MiB, 4096 MiB, NVIDIA GeForce RTX 3050 Laptop GPU".
   * :return: One {name, loadPercent, temperatureC, memoryMB, memoryTotalMB} for each line
   *   with all five fields, in megabytes as nvidia-smi counts them (MiB). A value nvidia-smi
   *   does not give, such as "[N/A]", is null. A line with fewer fields, such as "No devices
   *   were found", is not a GPU.
   */
  static parseGpus(output) {
    const gpus = [];
    for (const line of output.split(/\r?\n/)) {
      const [load, temperature, used, total, ...name] = line.split(",");
      if (name.length > 0) {
        gpus.push({
          name: name.join(",").trim(),
          loadPercent: Machine.number(load),
          temperatureC: Machine.number(temperature),
          memoryMB: Machine.number(used),
          memoryTotalMB: Machine.number(total),
        });
      }
    }
    return gpus;
  }

  /**
   * The number in one field of nvidia-smi's output.
   *
   * :param field: Such as "35", "35 %", "56.53" or "1009 MiB".
   * :return: The number, or null for "[N/A]", "[Not Supported]" or any other text.
   */
  static number(field) {
    const found = /^\s*(\d+(?:\.\d+)?)(?:\s*(?:%|[A-Za-z]+))?\s*$/.exec(field);
    return found ? Number(found[1]) : null;
  }

  /**
   * The middle of some samples' values, which one value far above or below the others
   * cannot move.
   *
   * :param values: Numbers, and null for a sample that gave none.
   * :return: The middle of the numbers in order, or the higher of the two middle ones when
   *   their count is even, so it is always a value nvidia-smi gave. Null when there is none.
   */
  static middle(values) {
    const known = values.filter((value) => value !== null).sort((a, b) => a - b);
    return known.length > 0 ? known[Math.floor(known.length / 2)] : null;
  }

  /**
   * Read the power state from Win32_Battery, on Windows only.
   *
   * :param run: The command runner, as read() takes it.
   * :param platform: The platform, such as "win32" or "linux".
   * :param notes: The reading's notes, which get one when the state stays unknown.
   * :return: "plugged in", "on battery" or "unknown".
   */
  static async readPower(run, platform, notes) {
    if (platform !== "win32") {
      notes.push("The power state is read only on Windows.");
      return "unknown";
    }
    let output;
    try {
      output = await run("powershell.exe", Machine.POWER_ARGS, {});
    } catch (error) {
      notes.push(`PowerShell failed to read Win32_Battery: ${Machine.failure(error)}.`);
      return "unknown";
    }
    const {power, note} = Machine.powerFrom(output);
    if (note !== null) {
      notes.push(note);
    }
    return power;
  }

  /**
   * The power state that PowerShell's output for POWER_ARGS stands for.
   *
   * :param output: The BatteryStatus code of each battery, one per line.
   * :return: {power, note}. With no battery, as on a desktop, the machine can only run on
   *   outside power: "plugged in". With several batteries, one that discharges makes it "on
   *   battery", else one with outside power makes it "plugged in". Codes that tell neither
   *   leave it "unknown", and the note names them. The note is null otherwise.
   */
  static powerFrom(output) {
    const codes = output.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
    const states = codes.map((code) => Machine.POWER_STATES.get(Number(code)) ?? "unknown");
    if (codes.length === 0) {
      return {power: "plugged in", note: null};
    }
    if (states.includes("on battery")) {
      return {power: "on battery", note: null};
    }
    if (states.includes("plugged in")) {
      return {power: "plugged in", note: null};
    }
    return {power: "unknown", note: `Win32_Battery's BatteryStatus (${codes.join(", ")}) does not say whether the machine is plugged in.`};
  }

  /**
   * Read the NoKey version: the commit checked out in the repository.
   *
   * :param run: The command runner, as read() takes it.
   * :param cwd: The folder to run git in.
   * :param notes: The reading's notes, which get one when git gives no commit.
   * :return: The commit's full hash, or null.
   */
  static async readCommit(run, cwd, notes) {
    let commit;
    try {
      commit = (await run("git", Machine.COMMIT_ARGS, {cwd})).trim();
    } catch (error) {
      notes.push(`git rev-parse HEAD failed: ${Machine.failure(error)}.`);
      return null;
    }
    if (!/^[0-9a-f]{40,64}$/.test(commit)) {
      notes.push(`git rev-parse HEAD printed no commit hash: ${JSON.stringify(commit.slice(0, 80))}.`);
      return null;
    }
    return commit;
  }

  /**
   * Why a command failed, in a few words, for a note.
   *
   * :param error: What Machine.execute, or a test's runner, rejected with.
   * :return: "not found", "no answer within 15 s", or the exit code and the first line the
   *   command printed, without a final period. That line comes from stderr, else from
   *   stdout, where nvidia-smi writes its errors, else from the error's message.
   */
  static failure(error) {
    if (error?.code === "ENOENT") {
      return "not found";
    }
    if (error?.killed) {
      return `no answer within ${Machine.TIMEOUT_MS / 1000} s`;
    }
    const firstLine = (text) => String(text ?? "").trim().split(/\r?\n/)[0].trim();
    const detail = (firstLine(error?.stderr) || firstLine(error?.stdout) || firstLine(error?.message ?? error)).replace(/\.$/, "");
    return Number.isInteger(error?.code) ? `exit ${error.code}: ${detail}` : detail;
  }

  /**
   * Run a command without a shell, and return what it printed.
   *
   * :param file: The program, such as "nvidia-smi". Windows finds nvidia-smi.exe on the PATH.
   * :param args: Its arguments.
   * :param options: {cwd}: the folder to run it in, the current one by default.
   * :return: Its standard output.
   * :raises Error: As execFile rejects: with code "ENOENT" when the program is missing, with
   *   killed set after TIMEOUT_MS, or with the exit code as code and the stderr text.
   */
  static async execute(file, args, {cwd} = {}) {
    const {stdout} = await execFileAsync(file, args, {cwd, encoding: "utf8", timeout: Machine.TIMEOUT_MS, windowsHide: true});
    return stdout;
  }

  /**
   * Whether Node runs this file as its main script, rather than a module importing it.
   *
   * :return: True for `node eval/src/machine.mjs`.
   */
  static isMain() {
    if (!process.argv[1]) {
      return false;
    }
    try {
      // Node resolves links in the main script's path before it sets import.meta.url.
      return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
    } catch {
      return false;
    }
  }
}

if (Machine.isMain()) {
  console.log(JSON.stringify(await Machine.read(), null, 2));
}
