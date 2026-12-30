// Checks eval/src/machine.mjs, which reads the machine a run starts on: the GPU from
// nvidia-smi, the power state from Win32_Battery and the NoKey version from git
// (Requirement 8.9), and marks the times unreliable above 20 percent of GPU load (8.10).
// Each test passes a runner that prints what those commands print, so no test starts
// nvidia-smi, PowerShell or git, and the tests pass on any machine.
// Run: npm test, or node --test eval/tests/machine.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { Machine } from "../src/machine.mjs";

const COMMIT = "59534ba285a28544094c47ed1563920175d7b31a";
const GPU_NAME = "NVIDIA GeForce RTX 3050 Laptop GPU";

/**
 * The line nvidia-smi prints for Machine.GPU_ARGS on the Reference_Laptop.
 *
 * :param load: The GPU's load, in percent.
 * :param units: Whether to print units, as nvidia-smi does without "nounits".
 * :return: The line, with Windows' line ending.
 */
function gpuLine(load, {units = false} = {}) {
  return units ? `${load} %, 56.53, 1009 MiB, 4096 MiB, ${GPU_NAME}\r\n` : `${load}, 56.53, 1009, 4096, ${GPU_NAME}\r\n`;
}

/**
 * An Error as execFile rejects with it when a command exits with an error.
 *
 * :param code: The exit code.
 * :param output: {stdout, stderr}: what the command printed.
 * :return: The error.
 */
function exited(code, {stdout = "", stderr = ""}) {
  return Object.assign(new Error("Command failed"), {code, stdout, stderr});
}

/**
 * A command runner that prints what the real commands would, and records each call.
 *
 * :param answers: An object from each program to its answer: a text, a list of texts for
 *   its calls in turn, or an Error to reject with. A program without an answer is missing.
 * :return: The runner. runner.calls lists each call's {file, args, options}.
 */
function runner(answers) {
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({file, args, options});
    if (!(file in answers)) {
      throw Object.assign(new Error(`spawn ${file} ENOENT`), {code: "ENOENT"});
    }
    const answer = Array.isArray(answers[file]) ? answers[file][calls.filter((call) => call.file === file).length - 1] : answers[file];
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  };
  run.calls = calls;
  return run;
}

/**
 * Read a Windows machine that answers every command, with no wait between GPU samples.
 *
 * :param answers: Answers that replace the Reference_Laptop's, as runner() takes them.
 * :return: {machine, run}: what Machine.read() returned, and the runner it used.
 */
async function readWindows(answers = {}) {
  const run = runner({"nvidia-smi": gpuLine(3), "powershell.exe": "2\r\n", git: `${COMMIT}\n`, ...answers});
  return {machine: await Machine.read({run, platform: "win32", gapMs: 0}), run};
}

test("a GPU load of 20 percent leaves the times reliable, and 21 percent marks them unreliable", async () => {
  const {machine: at20, run} = await readWindows({"nvidia-smi": gpuLine(20)});
  assert.deepEqual(at20, {
    commit: COMMIT,
    power: "plugged in",
    gpu: {name: GPU_NAME, loadPercent: 20, temperatureC: 56.53, memoryMB: 1009, memoryTotalMB: 4096, loadSamples: [20, 20, 20, 20, 20]},
    timesReliable: true,
    notes: [],
  });
  assert.deepEqual(run.calls.map((call) => call.file), ["nvidia-smi", "nvidia-smi", "nvidia-smi", "nvidia-smi", "nvidia-smi", "powershell.exe", "git"]);
  const {machine: at21} = await readWindows({"nvidia-smi": gpuLine(21)});
  assert.equal(at21.gpu.loadPercent, 21);
  assert.equal(at21.timesReliable, false);
  assert.deepEqual(at21.notes, ["The GPU's load, 21 %, is above 20 %."]);
});

test("the load is the middle of the samples, so one spike does not decide", async () => {
  const {machine: spike} = await readWindows({"nvidia-smi": [15, 23, 19, 17, 19].map((load) => gpuLine(load))});
  assert.deepEqual(spike.gpu.loadSamples, [15, 23, 19, 17, 19]);
  assert.equal(spike.gpu.loadPercent, 19);
  assert.equal(spike.timesReliable, true);
  const {machine: busy} = await readWindows({"nvidia-smi": [18, 22, 23, 21, 19].map((load) => gpuLine(load))});
  assert.equal(busy.gpu.loadPercent, 21);
  assert.equal(busy.timesReliable, false);
});

test("nvidia-smi's output parses with and without units, and a value it does not give is null", () => {
  const expected = [{name: GPU_NAME, loadPercent: 35, temperatureC: 56.53, memoryMB: 1009, memoryTotalMB: 4096}];
  assert.deepEqual(Machine.parseGpus(gpuLine(35, {units: true})), expected);
  assert.deepEqual(Machine.parseGpus(gpuLine(35)), expected);
  // A name with a comma, after fields nvidia-smi does not give on every GPU.
  assert.deepEqual(Machine.parseGpus("[N/A], 41, [Not Supported], [N/A], NVIDIA A100, PCIe\n"), [
    {name: "NVIDIA A100, PCIe", loadPercent: null, temperatureC: 41, memoryMB: null, memoryTotalMB: null},
  ]);
  assert.deepEqual(Machine.parseGpus("No devices were found\r\n"), []);
});

test("without nvidia-smi or PowerShell, as on a Linux runner, the values are unknown and the times unreliable", async () => {
  const run = runner({git: `${COMMIT}\n`});
  const machine = await Machine.read({run, platform: "linux", gapMs: 0});
  assert.deepEqual(machine, {
    commit: COMMIT,
    power: "unknown",
    gpu: null,
    timesReliable: false,
    notes: ["nvidia-smi failed: not found.", "The power state is read only on Windows."],
  });
  // One try at nvidia-smi, and no PowerShell off Windows.
  assert.deepEqual(run.calls.map((call) => call.file), ["nvidia-smi", "git"]);
});

test("a GPU without a load, or nvidia-smi failing, makes the times unreliable", async () => {
  const {machine: noLoad} = await readWindows({"nvidia-smi": `[N/A], 41, 300, 4096, ${GPU_NAME}\n`});
  assert.equal(noLoad.gpu.loadPercent, null);
  assert.equal(noLoad.timesReliable, false);
  assert.deepEqual(noLoad.notes, ["nvidia-smi gave no load for the GPU."]);
  // nvidia-smi prints its errors on stdout.
  const driver = exited(9, {stdout: "NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.\r\n"});
  const {machine: failed} = await readWindows({"nvidia-smi": driver});
  assert.equal(failed.gpu, null);
  assert.equal(failed.timesReliable, false);
  assert.deepEqual(failed.notes, ["nvidia-smi failed: exit 9: NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver."]);
  // A failure after some samples keeps them.
  const {machine: partial} = await readWindows({"nvidia-smi": [gpuLine(12), gpuLine(14), driver]});
  assert.deepEqual(partial.gpu.loadSamples, [12, 14]);
  assert.equal(partial.gpu.loadPercent, 14);
  assert.equal(partial.timesReliable, true);
  assert.match(partial.notes[0], /^nvidia-smi failed after 2 of 5 samples: exit 9: /);
});

test("each BatteryStatus code gives the power state Microsoft's documentation says", async () => {
  const states = {1: "on battery", 2: "plugged in", 3: "unknown", 4: "unknown", 5: "unknown", 6: "plugged in", 7: "plugged in", 8: "plugged in", 9: "plugged in", 10: "unknown", 11: "unknown"};
  for (const [code, power] of Object.entries(states)) {
    assert.equal(Machine.powerFrom(`${code}\r\n`).power, power, `BatteryStatus ${code}`);
  }
  // No battery, as on a desktop: the machine runs on outside power.
  assert.deepEqual(Machine.powerFrom(""), {power: "plugged in", note: null});
  // With two batteries, one that discharges means the machine runs on battery.
  assert.equal(Machine.powerFrom("2\r\n1\r\n").power, "on battery");
  assert.equal(Machine.powerFrom("3\r\n6\r\n").power, "plugged in");
  assert.deepEqual(Machine.powerFrom("3\r\n"), {power: "unknown", note: "Win32_Battery's BatteryStatus (3) does not say whether the machine is plugged in."});
  const {machine: onBattery} = await readWindows({"powershell.exe": "1\r\n"});
  assert.equal(onBattery.power, "on battery");
  assert.equal(onBattery.timesReliable, false);
  assert.deepEqual(onBattery.notes, ["The machine is on battery; power limits can affect inference times."]);
  const invalid = exited(1, {stderr: "Get-CimInstance : Invalid class \r\nAt line:1 char:2\r\n"});
  const {machine: failed} = await readWindows({"powershell.exe": invalid});
  assert.equal(failed.power, "unknown");
  assert.equal(failed.timesReliable, false);
  assert.deepEqual(failed.notes, ["PowerShell failed to read Win32_Battery: exit 1: Get-CimInstance : Invalid class."]);
});

test("the commit comes from git in the repository, and is null when git fails", async () => {
  const {machine, run} = await readWindows();
  assert.equal(machine.commit, COMMIT);
  const git = run.calls.find((call) => call.file === "git");
  assert.deepEqual(git.args, ["rev-parse", "HEAD"]);
  assert.equal(git.options.cwd, Machine.ROOT);
  assert.ok(existsSync(path.join(Machine.ROOT, "eval", "src", "machine.mjs")), "Machine.ROOT is not the repository");
  const notRepository = exited(128, {stderr: "fatal: not a git repository (or any of the parent directories): .git\n"});
  const {machine: failed} = await readWindows({git: notRepository});
  assert.equal(failed.commit, null);
  assert.deepEqual(failed.notes, ["git rev-parse HEAD failed: exit 128: fatal: not a git repository (or any of the parent directories): .git."]);
});
