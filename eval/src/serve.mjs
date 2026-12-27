// Serves the Evaluation_Harness's sites with the challenge's serve_site.mjs, after checking
// that no other program holds their ports (Requirement 8.11).
//
// Usage:
//   import { serve } from "./serve.mjs";
//   const served = await serve(sites);   run.mjs, before Chrome opens any page
//   ... open each served.servers[i].url ...
//   await served.stop();
//   node eval/src/serve.mjs [--site <id>]...   serves the sites until Ctrl+C
//
// serve() checks every site's port before it starts any server. A port is taken when a
// program accepts a connection on it, at the address the server will listen on or at any
// address the browser may open for the site's host (127.0.0.1 and ::1 for localhost), or
// when listening on it fails with EADDRINUSE or EACCES. Both tests are needed: on Windows,
// a program on 0.0.0.0 or :: does not make a listen on 127.0.0.1 fail. A taken port stops
// serve() with a PortInUseError that names each taken port and its site.
//
// Then it starts serve_site.mjs for each site in turn and waits until the server prints its
// "Open" line and the site answers 200 for /. If one cannot start, the others are stopped.
// Each server's output goes to eval/work/logs/serve-<id>.log. The servers end with stop(),
// when this process exits, and on SIGINT, SIGTERM or SIGHUP. A process killed outright
// cannot stop them; the next run then finds their ports taken.
import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { closeSync, existsSync, openSync, realpathSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { NokeySync } from "../../scripts/sync-nokey.mjs";
import { PATHS, readSites, servedFolder } from "./prepare.mjs";

// Where the challenge repository comes from, and its server script inside it.
const CHALLENGE_URL = "https://github.com/cognizant-ai-labs/agentic-web.git";
const SERVER_SCRIPT = ["skills", "agentify-website", "scripts", "serve_site.mjs"];

// The line serve_site.mjs prints once it listens, such as "Open http://127.0.0.1:8080/".
const READY_LINE = /^Open http/m;

/**
 * How long, in milliseconds: a port's connection test may wait, a server may take to answer
 * 200, between two readiness tests, and a stopped server may take before it is killed.
 */
export const TIMING = Object.freeze({probeMs: 3000, readyMs: 15000, pollMs: 50, stopMs: 5000});

// The signals that stop the servers before this process ends.
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

// Connection errors that show no program is at an address: refused, or not reachable at all.
const NOTHING_THERE = new Set(["ECONNREFUSED", "EADDRNOTAVAIL", "ENETUNREACH", "EHOSTUNREACH", "EAFNOSUPPORT"]);

// The listen errors that make a port taken, with what each one adds to the reason.
const LISTEN_TAKEN = {EADDRINUSE: "", EACCES: ", as when the system reserves the port"};

// The command line, printed for --help and after an argument error.
const USAGE = "Usage: node eval/src/serve.mjs [--site <id>]...\n"
  + "  Serves every site in eval/sites.json, or the named ones, until Ctrl+C.";

/**
 * What serve() throws when a port is taken. Its message names each taken port and its site.
 */
export class PortInUseError extends Error {
  /**
   * :param taken: What checkPorts() found, at least one {site, port, address, reason}.
   */
  constructor(taken) {
    const ports = taken.map((entry) => String(entry.port));
    const listed = new Intl.ListFormat("en", {type: "conjunction"}).format(ports);
    const find = process.platform === "win32"
      ? `netstat -ano | findstr "${ports.map((port) => `:${port}`).join(" ")}"`
      : `lsof ${ports.map((port) => `-i :${port}`).join(" ")}`;
    super([
      `${ports.length === 1 ? "Port" : "Ports"} ${listed} ${ports.length === 1 ? "is" : "are"} in use, so no site was served:`,
      ...taken.map(({site, port, reason}) => `  port ${port}, for the site "${site}": ${reason}`),
      `Stop the program that holds ${ports.length === 1 ? "it" : "them"}, then run this again. To find it: ${find}`,
    ].join("\n"));
    this.name = "PortInUseError";
    this.taken = taken;
  }
}

/**
 * The address the browser opens for a site.
 *
 * :param site: A site from the sites file.
 * :return: Such as "http://localhost:8081/" or "http://[::1]:8083/".
 */
export function siteUrl(site) {
  return `http://${net.isIPv6(site.host) ? `[${site.host}]` : site.host}:${site.port}/`;
}

// ----- Checking the ports ---------------------------------------------------------------

/**
 * Find the sites whose port another program holds. It starts nothing, and leaves every
 * port as it found it.
 *
 * :param sites: Sites from the sites file.
 * :param options: {probeMs}: how long a connection test may wait; TIMING.probeMs by default.
 * :return: One {site, port, address, reason} per taken site, in the sites' order: its id,
 *   its port, the address where the port is taken and why. Empty when every port is free.
 */
export async function checkPorts(sites, {probeMs = TIMING.probeMs} = {}) {
  const taken = [];
  // One site after the other, so a listen test never answers another site's connection test.
  for (const site of sites) {
    const found = await portTaken(site, probeMs);
    if (found !== null) {
      taken.push({site: site.id, port: site.port, ...found});
    }
  }
  return taken;
}

/**
 * Test one site's port: connect to each address first, then listen where the server will.
 *
 * :param site: A site.
 * :param probeMs: How long a connection test may wait.
 * :return: {address, reason} for the first test that finds the port taken, or null.
 */
async function portTaken(site, probeMs) {
  const addresses = new Set([...await addressesOf(site.listen), ...await addressesOf(site.host)]);
  for (const address of addresses) {
    const reason = await connectTest(address, site.port, probeMs);
    if (reason !== null) {
      return {address, reason};
    }
  }
  const reason = await listenTest(site.listen, site.port);
  return reason === null ? null : {address: site.listen, reason};
}

/**
 * The addresses a host name stands for. Chrome opens localhost at 127.0.0.1 and at ::1.
 *
 * :param host: An address, with or without brackets, or a host name.
 * :return: The addresses, without brackets.
 */
async function addressesOf(host) {
  const name = host.replace(/^\[(.*)\]$/, "$1");
  if (net.isIP(name) !== 0) {
    return [name];
  }
  if (name.toLowerCase() === "localhost") {
    return ["127.0.0.1", "::1"];
  }
  return (await lookup(name, {all: true})).map((found) => found.address);
}

/**
 * Whether a program accepts connections at an address and port.
 *
 * :param address: The address.
 * :param port: The port.
 * :param probeMs: How long to wait for an answer.
 * :return: Why the port counts as taken, or null when the connection is refused, or the
 *   address cannot be reached, so nothing there can answer the browser.
 */
function connectTest(address, port, probeMs) {
  const at = hostPort(address, port);
  return new Promise((resolve) => {
    const socket = net.connect({host: address, port, timeout: probeMs});
    const finish = (reason) => {
      socket.destroy();
      resolve(reason);
    };
    socket.once("connect", () => finish(`a program accepts connections at ${at}`));
    socket.once("timeout", () => finish(`a connection to ${at} is neither accepted nor refused within ${probeMs / 1000} s`));
    socket.once("error", (error) => finish(NOTHING_THERE.has(error.code) ? null : `a connection to ${at} fails with ${error.code ?? error.message} instead of being refused`));
  });
}

/**
 * Whether listening on an address and port fails as it does on a taken port.
 *
 * :param address: The address the server will listen on.
 * :param port: The port.
 * :return: Why the port counts as taken, or null when the listen works. Other failures,
 *   such as an address this machine lacks, are left for the server to report.
 */
function listenTest(address, port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (error) => {
      const more = LISTEN_TAKEN[error.code];
      resolve(more === undefined ? null : `listening on ${hostPort(address, port)} fails with ${error.code}${more}`);
    });
    server.listen({host: address, port}, () => server.close(() => resolve(null)));
  });
}

/**
 * An address and port as a URL writes them.
 *
 * :param address: The address, without brackets.
 * :param port: The port.
 * :return: Such as "127.0.0.1:8080" or "[::1]:8083".
 */
function hostPort(address, port) {
  return `${net.isIPv6(address) ? `[${address}]` : address}:${port}`;
}

// ----- Serving --------------------------------------------------------------------------

/**
 * Check every site's files and port, then start one server per site and wait until each
 * site answers.
 *
 * :param sites: Sites from the sites file, each with its own port.
 * :param options: All optional:
 *   - paths: the folders, as prepare.mjs's PATHS; PATHS by default.
 *   - script: the server script; serve_site.mjs in paths.challenge by default.
 *   - start(file, args, options): starts a process and returns its ChildProcess, as
 *     child_process.spawn does, which is the default.
 *   - logs: the folder for the servers' logs; logs/ next to paths.work by default.
 *   - probeMs and readyMs: as in TIMING.
 * :return: The running servers: servers lists one {id, url, folder, log, pid} per site, in
 *   the sites' order, and stop() ends them all and resolves once they have ended.
 * :raises PortInUseError: When a port is taken. No server has started then.
 * :raises Error: When the server script or a site's folder is missing, saying how to get
 *   it, or when a server does not start. The servers started before it are stopped.
 */
export async function serve(sites, options = {}) {
  const {paths = PATHS, start = spawn, probeMs = TIMING.probeMs, readyMs = TIMING.readyMs} = options;
  const script = options.script ?? path.join(paths.challenge, ...SERVER_SCRIPT);
  const logs = options.logs ?? path.join(path.dirname(paths.work), "logs");
  await checkFiles(sites, script, paths);
  const taken = await checkPorts(sites, {probeMs});
  if (taken.length > 0) {
    throw new PortInUseError(taken);
  }
  await mkdir(logs, {recursive: true});
  const served = new ServedSites();
  try {
    for (const site of sites) {
      await served.start(site, {script, start, folder: servedFolder(site, paths), logs, readyMs});
    }
  } catch (error) {
    await served.stop();
    throw error;
  }
  return served;
}

/**
 * Stop before starting anything when the server script or a site's folder is missing.
 *
 * :param sites: The sites.
 * :param script: The server script.
 * :param paths: The folders, as in PATHS.
 * :raises Error: Naming what is missing and how to get it.
 */
async function checkFiles(sites, script, paths) {
  if (!(await NokeySync.isFile(script))) {
    const challenge = NokeySync.shown(paths.challenge);
    const quoted = /\s/.test(challenge) ? `"${challenge}"` : challenge;
    if (NokeySync.contains(paths.challenge, script) && !existsSync(paths.challenge)) {
      throw new Error([
        `The challenge repository is missing: there is no ${challenge} folder, and its serve_site.mjs serves the sites.`,
        "Clone it there, then run this again:",
        `  git clone --depth 1 ${CHALLENGE_URL} ${quoted}`,
      ].join("\n"));
    }
    const advice = NokeySync.contains(paths.challenge, script) ? ` The challenge repository may be out of date: git -C ${quoted} pull` : "";
    throw new Error(`The server script ${NokeySync.shown(script)} is missing.${advice}`);
  }
  for (const site of sites) {
    const folder = servedFolder(site, paths);
    if (!(await NokeySync.isFile(path.join(folder, "index.html")))) {
      throw new Error(site.prepare === "adopt"
        ? `The site "${site.id}" has no working copy in ${NokeySync.shown(folder)}. Make it with: npm run eval:prepare`
        : `${NokeySync.shown(folder)}, the folder of the site "${site.id}", has no index.html. Correct its source in eval/sites.json.`);
    }
  }
}

/**
 * The servers that serve() started, and what ends them.
 */
class ServedSites {
  constructor() {
    // One {id, url, folder, log, pid} per server that answers.
    this.servers = [];
    // One entry per process started: {id, url, log, child, stdout, output, ended, closed}.
    this.entries = [];
    this.stopping = null;
    this.killAll = () => {
      for (const entry of this.entries) {
        if (entry.ended === null) {
          entry.child.kill();
        }
      }
    };
    this.onSignal = (signal) => {
      this.killAll();
      this.release();
      // With no other listener, end the process, as the signal would have.
      if (process.listenerCount(signal) === 0) {
        process.exit(128 + (os.constants.signals[signal] ?? 0));
      }
    };
    process.on("exit", this.killAll);
    for (const signal of SIGNALS) {
      process.on(signal, this.onSignal);
    }
  }

  /**
   * Start one site's server and wait until the site answers.
   *
   * :param site: The site.
   * :param options: {script, start, folder, logs, readyMs}, as serve() works them out.
   * :raises Error: When the server ends, or the site does not answer 200 for / in time.
   */
  async start(site, {script, start, folder, logs, readyMs}) {
    const log = path.join(logs, `serve-${site.id}.log`);
    const args = [script, folder, "--host", site.listen, "--port", String(site.port), "--open-as", site.host];
    const fd = openSync(log, "w");
    writeSync(fd, `# ${new Date().toISOString()}: ${[process.execPath, ...args].join(" ")}\n`);
    let child;
    try {
      child = start(process.execPath, args, {stdio: ["ignore", "pipe", "pipe"], windowsHide: true});
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    const entry = {id: site.id, url: siteUrl(site), log, child, stdout: "", output: "", ended: null};
    entry.closed = new Promise((resolve) => child.once("close", resolve)).finally(() => closeSync(fd));
    child.once("exit", (code, signal) => {
      entry.ended ??= {code, signal};
    });
    child.on("error", (error) => {
      entry.ended ??= {error};
    });
    const keep = (chunk, isStdout) => {
      writeSync(fd, chunk);
      entry.output = (entry.output + chunk).slice(-4000);
      entry.stdout = isStdout ? (entry.stdout + chunk).slice(-4000) : entry.stdout;
    };
    child.stdout.on("data", (chunk) => keep(chunk, true));
    child.stderr.on("data", (chunk) => keep(chunk, false));
    this.entries.push(entry);
    await this.ready(entry, readyMs);
    this.servers.push({id: site.id, url: entry.url, folder, log, pid: child.pid});
  }

  /**
   * Wait until a server has printed its "Open" line and its site answers 200 for /.
   *
   * :param entry: The server's entry.
   * :param readyMs: How long it may take.
   * :raises Error: When it ends first, with its last lines, or when the time is up.
   */
  async ready(entry, readyMs) {
    const deadline = Date.now() + readyMs;
    let status = null;
    for (;;) {
      if (entry.ended !== null) {
        await entry.closed;
        const {code, signal, error} = entry.ended;
        const how = error ? `as it could not start: ${error.message}` : signal ? `by ${signal}` : `with exit code ${code}`;
        const lines = entry.output.split(/\r?\n/).filter((line) => line.trim() !== "").slice(-5).map((line) => `  ${line}`);
        throw new Error([`The server for the site "${entry.id}" stopped before it was ready, ${how}:`, ...lines, `Its log: ${NokeySync.shown(entry.log)}`].join("\n"));
      }
      if (READY_LINE.test(entry.stdout)) {
        status = await statusOf(entry.url);
        if (status === 200) {
          return;
        }
      }
      if (Date.now() >= deadline) {
        const answer = status === null ? "" : `: it answered ${status}`;
        throw new Error(`The server for the site "${entry.id}" did not answer 200 for ${entry.url} within ${readyMs / 1000} s${answer}. Its log: ${NokeySync.shown(entry.log)}`);
      }
      await sleep(TIMING.pollMs);
    }
  }

  /**
   * End every server, once: a second call returns the first call's promise, which resolves
   * when every server has ended. A server that takes longer than TIMING.stopMs is killed.
   */
  stop() {
    this.stopping ??= this.stopAll();
    return this.stopping;
  }

  async stopAll() {
    this.killAll();
    await Promise.all(this.entries.map(async (entry) => {
      const timer = setTimeout(() => entry.child.kill("SIGKILL"), TIMING.stopMs);
      await entry.closed;
      clearTimeout(timer);
    }));
    this.release();
  }

  // Stop watching this process's exit and signals.
  release() {
    process.off("exit", this.killAll);
    for (const signal of SIGNALS) {
      process.off(signal, this.onSignal);
    }
  }
}

/**
 * The status a GET of a URL answers with.
 *
 * :param url: The URL.
 * :return: The HTTP status, or null when there is no answer within 2 s.
 */
function statusOf(url) {
  return new Promise((resolve) => {
    const request = http.get(url, {agent: false, timeout: 2000}, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.once("timeout", () => request.destroy());
    request.once("error", () => resolve(null));
  });
}

// ----- The command ----------------------------------------------------------------------

/**
 * Run the command: serve the sites, print their addresses, and stop them on Ctrl+C.
 *
 * :param argv: The arguments after the script's name.
 * :param paths: The folders, as in PATHS.
 * :param out: Where to print: an object with log and error, such as console.
 * :return: The process exit code: 0 after Ctrl+C, 1 when the sites cannot be served, and 2
 *   on a bad argument.
 */
export async function main(argv, paths = PATHS, out = console) {
  let values;
  try {
    ({values} = parseArgs({args: argv, options: {site: {type: "string", multiple: true}, help: {type: "boolean", short: "h"}}}));
  } catch (error) {
    out.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    out.log(USAGE);
    return 0;
  }
  let served;
  try {
    const {sites} = await readSites(paths.sites);
    const unknown = (values.site ?? []).filter((id) => !sites.some((site) => site.id === id));
    if (unknown.length > 0) {
      out.error(`${NokeySync.shown(paths.sites)} has no site ${unknown.join(", ")}. Its sites: ${sites.map((site) => site.id).join(", ")}.\n${USAGE}`);
      return 2;
    }
    served = await serve(values.site ? sites.filter((site) => values.site.includes(site.id)) : sites, {paths});
  } catch (error) {
    out.error(`Serve failed: ${error.message}`);
    return 1;
  }
  const interrupted = new Promise((resolve) => process.once("SIGINT", resolve));
  for (const {id, url, log} of served.servers) {
    out.log(`serving  ${id.padEnd(13)} ${url}  log: ${NokeySync.shown(log)}`);
  }
  out.log("Press Ctrl+C to stop.");
  await interrupted;
  await served.stop();
  out.log("Stopped.");
  return 0;
}

/**
 * Whether Node runs this file as its main script, rather than a module importing it.
 *
 * :return: True for `node eval/src/serve.mjs`.
 */
function isMain() {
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

if (isMain()) {
  process.exitCode = await main(process.argv.slice(2));
}
