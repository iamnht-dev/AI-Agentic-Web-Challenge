// Checks eval/src/serve.mjs, which checks the sites' ports before it serves them with the
// challenge's serve_site.mjs (Requirement 8.11). The tests run a small stand-in for
// serve_site.mjs, written to a temporary folder, on ports the system picks, so they need no
// agentic-web/, run on CI, and never touch the sites' own ports.
// Run: npm test, or node --test eval/tests/serve.test.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkPorts, PortInUseError, serve } from "../src/serve.mjs";

const SCRIPT = fileURLToPath(new URL("../src/serve.mjs", import.meta.url));
const TEMP = await mkdtemp(path.join(os.tmpdir(), "nokey-serve-"));
after(() => rm(TEMP, {recursive: true, force: true}));

/**
 * Each site's page.
 */
const PAGE = "<!doctype html>\n<title>Demo Inn</title>\n";

/**
 * A stand-in for serve_site.mjs: the same arguments, and the same "Open" line once it
 * listens. It serves the folder's index.html for /, and fails like serve_site.mjs when the
 * folder holds a file named fail-to-start.
 */
const STUB = `import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const [folder, ...options] = process.argv.slice(2);
const option = (name) => options[options.indexOf(name) + 1];
if (existsSync(path.join(folder, "fail-to-start"))) {
  console.error("Cannot serve " + folder + ": told to fail.");
  process.exitCode = 2;
} else {
  const server = http.createServer((request, response) => {
    const found = request.url === "/";
    response.writeHead(found ? 200 : 404, {"Content-Type": "text/html; charset=utf-8"});
    response.end(found ? readFileSync(path.join(folder, "index.html")) : "Not found");
  });
  server.listen(Number(option("--port")), option("--host"), () => {
    const host = option("--open-as");
    console.log("Open http://" + (host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host) + ":" + server.address().port + "/");
  });
}
`;
const STUB_FILE = path.join(TEMP, "serve_site.mjs");
await writeFile(STUB_FILE, STUB);

/**
 * A program that serves one site, prints its server's process id, then ends as told:
 * "exit" calls process.exit(), and "SIGINT" gets the signal as Ctrl+C would send it.
 */
const PARENT = `import { serve } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
const [how, json] = process.argv.slice(2);
const {paths, site, script} = JSON.parse(json);
const served = await serve([site], {paths, script});
await new Promise((resolve) => process.stdout.write(served.servers[0].pid + "\\n", resolve));
if (how === "exit") {
  process.exit(0);
}
process.emit("SIGINT", "SIGINT");
`;

/**
 * Make a test's own repository, with one folder holding PAGE per site.
 *
 * :param name: The test's folder in the temporary folder.
 * :param ids: The sites that get a folder.
 * :return: The folders to give serve(), as in PATHS. Its challenge folder does not exist.
 */
async function repository(name, ids) {
  const root = path.join(TEMP, name);
  for (const id of ids) {
    await mkdir(path.join(root, id), {recursive: true});
    await writeFile(path.join(root, id, "index.html"), PAGE);
  }
  return {root, sites: path.join(root, "sites.json"), work: path.join(root, "work", "sites"), nokey: path.join(root, "nokey"), challenge: path.join(root, "challenge")};
}

/**
 * A site as the sites file gives it, served from its own folder.
 *
 * :param id: Its id, which is also its folder.
 * :param port: Its port.
 * :param fields: Fields that replace the defaults, such as {host: "localhost"}.
 * :return: The site.
 */
function site(id, port, fields = {}) {
  return {id, name: id, source: id, prepare: "as-is", listen: "127.0.0.1", host: "127.0.0.1", port, launcher: null, region: "#cart", ...fields};
}

/**
 * Hold a port, as another program would: listen on it and accept connections.
 *
 * :param host: The address to listen on.
 * :return: The listening server. Its port is one the system picked.
 */
async function hold(host) {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  return server;
}

/**
 * Ports that are free now, one per count, all different.
 *
 * :param count: How many.
 * :return: The ports.
 */
async function freePorts(count) {
  const servers = await Promise.all(Array.from({length: count}, () => hold("127.0.0.1")));
  const ports = servers.map((server) => server.address().port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}

/**
 * GET a URL, with no connection kept afterwards.
 *
 * :param url: The URL.
 * :return: {status, body}.
 */
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, {agent: false}, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => resolve({status: response.statusCode, body}));
    }).once("error", reject);
  });
}

test("a port another program holds stops serve before any server starts, and the error names the port", async () => {
  const paths = await repository("taken", ["inn", "home"]);
  const held = await hold("127.0.0.1");
  const {port} = held.address();
  const started = [];
  const start = (...args) => {
    started.push(args);
    throw new Error("No server may start.");
  };
  try {
    // The free site comes first, so serve() must check every port before it starts one.
    const [free] = await freePorts(1);
    await assert.rejects(serve([site("inn", free), site("home", port)], {paths, script: STUB_FILE, start}), (error) => {
      assert.ok(error instanceof PortInUseError, String(error));
      assert.match(error.message, new RegExp(`^Port ${port} is in use, so no site was served:$`, "m"));
      assert.match(error.message, new RegExp(`^ {2}port ${port}, for the site "home": a program accepts connections at 127\\.0\\.0\\.1:${port}$`, "m"));
      assert.deepEqual(error.taken.map(({site: id, port: taken}) => [id, taken]), [["home", port]]);
      return true;
    });
  } finally {
    await new Promise((resolve) => held.close(resolve));
  }
  assert.deepEqual(started, []);
  // Nothing was written either: the logs folder comes after the check.
  await assert.rejects(stat(path.join(paths.root, "work", "logs")), {code: "ENOENT"});
});

test("for a site opened as localhost, a program on ::1 at its port takes it too", async (t) => {
  let held;
  try {
    held = await hold("::1");
  } catch {
    t.skip("this machine has no IPv6 loopback");
    return;
  }
  const {port} = held.address();
  try {
    const taken = await checkPorts([site("inn", port, {host: "localhost"})]);
    assert.deepEqual(taken.map(({site: id, address}) => [id, address]), [["inn", "::1"]]);
    assert.match(taken[0].reason, new RegExp(`at \\[::1\\]:${port}$`));
    // A site opened as 127.0.0.1 never reaches ::1, so the same port is free for it.
    assert.deepEqual(await checkPorts([site("inn", port)]), []);
  } finally {
    await new Promise((resolve) => held.close(resolve));
  }
});

test("serve starts the server on a free port, waits until the site answers, and stop() frees the port", async () => {
  const paths = await repository("serve", ["inn"]);
  const [port] = await freePorts(1);
  const calls = [];
  const start = (file, args, options) => {
    calls.push([file, ...args]);
    return spawn(file, args, options);
  };
  const served = await serve([site("inn", port)], {paths, script: STUB_FILE, start});
  const folder = path.join(paths.root, "inn");
  const log = path.join(paths.root, "work", "logs", "serve-inn.log");
  try {
    assert.deepEqual(calls, [[process.execPath, STUB_FILE, folder, "--host", "127.0.0.1", "--port", String(port), "--open-as", "127.0.0.1"]]);
    assert.deepEqual(served.servers.map(({id, url, folder: from, log: file}) => [id, url, from, file]), [["inn", `http://127.0.0.1:${port}/`, folder, log]]);
    assert.deepEqual(await get(served.servers[0].url), {status: 200, body: PAGE});
  } finally {
    await served.stop();
  }
  assert.deepEqual(await checkPorts([site("inn", port)]), []);
  assert.match(await readFile(log, "utf8"), new RegExp(`^Open http://127\\.0\\.0\\.1:${port}/$`, "m"));
  // A second stop() has nothing left to do.
  await served.stop();
});

test("when a server cannot start, serve stops the ones it started and says why", async () => {
  const paths = await repository("fails", ["inn", "home"]);
  await writeFile(path.join(paths.root, "home", "fail-to-start"), "");
  const [first, second] = await freePorts(2);
  await assert.rejects(serve([site("inn", first), site("home", second)], {paths, script: STUB_FILE}), (error) => {
    assert.match(error.message, /^The server for the site "home" stopped before it was ready, with exit code 2:$/m);
    assert.match(error.message, /^ {2}Cannot serve .*home: told to fail\.$/m);
    return true;
  });
  assert.deepEqual(await checkPorts([site("inn", first)]), []);
});

test("without the challenge repository, serve says how to clone it, and without a working copy, how to make it", async () => {
  const paths = await repository("missing", ["inn"]);
  const [port] = await freePorts(1);
  await assert.rejects(
    serve([site("inn", port)], {paths}),
    /^Error: The challenge repository is missing[^]*\n {2}git clone --depth 1 https:\/\/github\.com\/cognizant-ai-labs\/agentic-web\.git /,
  );
  await assert.rejects(serve([site("inn", port, {prepare: "adopt"})], {paths, script: STUB_FILE}), /has no working copy in .*\. Make it with: npm run eval:prepare$/);
});

test("the servers end when the process that started them exits, or gets SIGINT", async () => {
  const paths = await repository("parent", ["inn"]);
  const parent = path.join(paths.root, "parent.mjs");
  await writeFile(parent, PARENT);
  for (const [how, status] of [["exit", 0], ["SIGINT", 130]]) {
    const [port] = await freePorts(1);
    const result = spawnSync(process.execPath, [parent, how, JSON.stringify({paths, site: site("inn", port), script: STUB_FILE})], {encoding: "utf8", timeout: 60000});
    assert.equal(result.status, status, result.stdout + result.stderr);
    const pid = Number(result.stdout.trim());
    assert.ok(Number.isInteger(pid) && pid > 0, result.stdout);
    let taken = await checkPorts([site("inn", port)]);
    for (let wait = 0; taken.length > 0 && wait < 50; wait += 1) {
      await sleep(100);
      taken = await checkPorts([site("inn", port)]);
    }
    if (taken.length > 0) {
      process.kill(pid);
    }
    assert.deepEqual(taken, [], `the server outlived its parent after ${how}`);
  }
});

test("the command refuses an unknown argument, with its usage and exit code 2", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--bogus"], {encoding: "utf8"});
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^Usage: node eval\/src\/serve\.mjs /m);
});
