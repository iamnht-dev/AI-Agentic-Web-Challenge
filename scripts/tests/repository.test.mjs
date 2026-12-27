// Checks the repository's tooling with plain reads of three files: the npm scripts in
// package.json (Requirement 10.9), the paths .gitignore keeps out of git (10.10), and
// the deploy workflow's test job, which must pass before the site is published (11.1,
// 11.2).
// Run: npm test, or node --test scripts/tests/repository.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * The repository: the folder that holds scripts/.
 */
const ROOT = new URL("../../", import.meta.url);

/**
 * Read a file of the repository.
 *
 * :param file: The file's path from the repository's root.
 * :return: Its text.
 */
function read(file) {
  return readFile(new URL(file, ROOT), "utf8");
}

/**
 * The jobs of a GitHub Actions workflow, each with the lines under its name.
 *
 * :param yaml: The workflow's text.
 * :return: An object from each job's name to its text.
 */
function jobs(yaml) {
  const found = {};
  let name = null;
  let inJobs = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inJobs = /^jobs:\s*$/.test(line);
      name = null;
    } else if (inJobs && /^ {2}[\w-]+:\s*$/.test(line)) {
      name = line.trim().slice(0, -1);
      found[name] = "";
    } else if (name) {
      found[name] += `${line}\n`;
    }
  }
  return found;
}

test("package.json has a command for each job, and npm test runs every test folder", async () => {
  const {scripts} = JSON.parse(await read("package.json"));
  for (const name of ["test", "sync", "sync:check", "build:network", "serve", "eval:prepare", "eval"]) {
    assert.equal(typeof scripts[name], "string", `package.json has no "${name}" script`);
  }
  assert.match(scripts.test, /^node --test /);
  const patterns = scripts.test.match(/"[^"]*"|'[^']*'|\S+/g).map((part) => part.replace(/^["']|["']$/g, ""));
  for (const folder of ["nokey/tests", "com-tam_agentified/tests", "eval/tests", "scripts/tests"]) {
    // **/ reaches the tests in subfolders, such as nokey/tests/prompt/.
    assert.ok(patterns.includes(`${folder}/**/*.test.mjs`), `npm test does not run ${folder}/**/*.test.mjs`);
  }
});

test(".gitignore keeps the evaluation's work folder and node_modules out of git", async () => {
  const entries = (await read(".gitignore")).split(/\r?\n/).map((line) => line.trim().replace(/^\/|\/$/g, ""));
  for (const entry of ["eval/work", "node_modules"]) {
    assert.ok(entries.includes(entry), `.gitignore does not list ${entry}/`);
  }
});

test("the deploy workflow installs, tests and checks NoKey's copy before it publishes", async () => {
  const {test: check, deploy} = jobs(await read(".github/workflows/pages.yml"));
  assert.ok(check && deploy, "the workflow has no test job or no deploy job");
  const runs = [...check.matchAll(/^\s*(?:-\s+)?run:\s*(.+?)\s*$/gm)].map((found) => found[1]);
  for (const command of ["npm ci", "npm test", "npm run sync:check"]) {
    assert.ok(runs.includes(command), `the test job does not run ${command}`);
  }
  assert.ok(runs.indexOf("npm ci") < runs.indexOf("npm test"), "the test job runs npm test before npm ci");
  assert.match(deploy, /^\s*needs:\s*(?:test|\[[^\]]*\btest\b[^\]]*\])\s*$/m, "the deploy job does not wait for the test job");
});
