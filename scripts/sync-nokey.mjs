// Keeps the Demo_Site's copy of NoKey, com-tam_agentified/nokey/, in step with nokey/.
//
// Usage:
//   node scripts/sync-nokey.mjs [--check] [--from <folder>] [--to <folder>]
//   npm run sync          update the copy
//   npm run sync:check    change nothing, and fail when the copy differs
//
// The copy holds exactly the files a site needs to run NoKey: nokey.js, boot.js and
// worker.js, and every file under src/ and vendor/. A sync copies each of them that the
// copy lacks or holds with other bytes, and removes every other file from the copy, with
// any folder that leaves empty. A file nokey/ does not have, such as boot.js before it is
// written, is left out. nokey/README.md and nokey/tests/ are never copied.
//
// --from and --to name other folders, as the tests do. By default they are nokey/ and
// com-tam_agentified/nokey/ in the repository that holds this script, wherever it runs from.
// Two rules stop a wrong folder from losing files. The source must hold nokey.js and
// worker.js, and the two folders must be separate. A sync deletes files only from a copy
// that holds nokey.js, so a mistyped --to cannot empty a site's own folder.
//
// Exit codes: 0 when the copy matches or a sync made it match, 1 when --check finds a
// difference, 2 on a bad argument, a wrong folder or a failed read or write.
import { realpathSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/**
 * Compares the Demo_Site's copy of NoKey with nokey/, and brings the copy in step.
 */
export class NokeySync {
  /**
   * The repository: the folder that holds scripts/.
   */
  static ROOT = fileURLToPath(new URL("..", import.meta.url));

  /**
   * The folders a sync reads from and writes to, unless --from and --to name others.
   */
  static FROM = path.join(NokeySync.ROOT, "nokey");
  static TO = path.join(NokeySync.ROOT, "com-tam_agentified", "nokey");

  /**
   * The files at the top of nokey/ that the copy holds, when nokey/ has them.
   */
  static FILES = ["nokey.js", "boot.js", "worker.js"];

  /**
   * The folders of nokey/ whose files the copy holds, at any depth.
   */
  static FOLDERS = ["src", "vendor"];

  /**
   * Without these files a folder is not NoKey's, and a sync from it would empty the copy.
   */
  static REQUIRED = ["nokey.js", "worker.js"];

  /**
   * The command line, printed after an argument error.
   */
  static USAGE = "Usage: node scripts/sync-nokey.mjs [--check] [--from <nokey folder>] [--to <copy folder>]";

  /**
   * Compare the copy with the source and, unless check is set, bring the copy in step.
   *
   * :param options: {from, to, check}. The folders default to FROM and TO. A relative
   *   folder is taken from the current folder.
   * :return: The differences found before any change, sorted by file: one {file, kind}
   *   each, where file is the path in the copy with forward slashes and kind is "missing",
   *   "different" or "extra".
   * :raises Error: When a folder is wrong (see checkFolders and apply), or a read or write fails.
   */
  static async run({from = NokeySync.FROM, to = NokeySync.TO, check = false} = {}) {
    const source = path.resolve(from);
    const copy = path.resolve(to);
    await NokeySync.checkFolders(source, copy);
    const differences = await NokeySync.compare(source, copy);
    if (!check) {
      await NokeySync.apply(source, copy, differences);
    }
    return differences;
  }

  /**
   * Stop before a comparison that cannot be right: from a folder that is not NoKey's, or
   * between folders that hold one another.
   *
   * :param from: The absolute source folder.
   * :param to: The absolute copy folder.
   * :raises Error: When the source lacks a REQUIRED file, or one folder is or holds the other.
   */
  static async checkFolders(from, to) {
    for (const name of NokeySync.REQUIRED) {
      if (!(await NokeySync.isFile(path.join(from, name)))) {
        throw new Error(`${NokeySync.shown(from)} has no ${name}, so it is not NoKey's folder.`);
      }
    }
    if (NokeySync.contains(from, to) || NokeySync.contains(to, from)) {
      throw new Error(`The copy, ${NokeySync.shown(to)}, and the source, ${NokeySync.shown(from)}, must be separate folders, neither inside the other.`);
    }
  }

  /**
   * Find what the copy lacks, holds with other bytes, or holds besides NoKey's files.
   *
   * :param from: The absolute source folder.
   * :param to: The absolute copy folder, which may not exist yet.
   * :return: The differences, as run() returns them.
   */
  static async compare(from, to) {
    const wanted = await NokeySync.managedFiles(from);
    const present = new Set(await NokeySync.filesIn(to));
    const differences = [];
    for (const file of wanted) {
      if (!present.has(file)) {
        differences.push({file, kind: "missing"});
        continue;
      }
      const [mine, theirs] = await Promise.all([readFile(path.join(from, file)), readFile(path.join(to, file))]);
      if (!mine.equals(theirs)) {
        differences.push({file, kind: "different"});
      }
    }
    const kept = new Set(wanted);
    for (const file of present) {
      if (!kept.has(file)) {
        differences.push({file, kind: "extra"});
      }
    }
    return differences.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  }

  /**
   * Fix each difference: remove the extra files first, then copy the missing and different
   * ones, so a file and a folder may swap places.
   *
   * :param from: The absolute source folder.
   * :param to: The absolute copy folder.
   * :param differences: What compare() found.
   * :raises Error: When files would be removed from a folder that has no nokey.js, such as
   *   the site's own folder named by mistake. Nothing is changed then.
   */
  static async apply(from, to, differences) {
    const extra = differences.filter((difference) => difference.kind === "extra");
    if (extra.length > 0 && !(await NokeySync.isFile(path.join(to, "nokey.js")))) {
      throw new Error(`${NokeySync.shown(to)} has no nokey.js, so it is not a copy of NoKey, and a sync would delete its other files. Name the copy's folder, or empty this one first.`);
    }
    for (const {file} of extra) {
      await rm(path.join(to, file));
      await NokeySync.removeEmptyFolders(to, file);
    }
    for (const {file, kind} of differences) {
      if (kind !== "extra") {
        const target = path.join(to, file);
        await mkdir(path.dirname(target), {recursive: true});
        await copyFile(path.join(from, file), target);
      }
    }
  }

  /**
   * Remove the folders a removed file leaves empty, up to the copy's own folder, which stays.
   *
   * :param to: The absolute copy folder.
   * :param file: The removed file's path in the copy, with forward slashes.
   */
  static async removeEmptyFolders(to, file) {
    for (let folder = path.posix.dirname(file); folder !== "."; folder = path.posix.dirname(folder)) {
      const target = path.join(to, folder);
      if ((await readdir(target)).length > 0) {
        return;
      }
      await rmdir(target);
    }
  }

  /**
   * The files of a NoKey folder that its copy holds.
   *
   * :param from: The absolute source folder.
   * :return: Their paths in the folder, with forward slashes.
   */
  static async managedFiles(from) {
    const files = [];
    for (const name of NokeySync.FILES) {
      if (await NokeySync.isFile(path.join(from, name))) {
        files.push(name);
      }
    }
    for (const folder of NokeySync.FOLDERS) {
      files.push(...await NokeySync.filesIn(from, folder));
    }
    return files;
  }

  /**
   * Every file under a folder, at any depth.
   *
   * :param root: The absolute folder the paths start from.
   * :param folder: The folder to list, as a path in root; root itself by default.
   * :return: The files' paths in root, with forward slashes. A missing folder has none.
   */
  static async filesIn(root, folder = "") {
    let entries;
    try {
      entries = await readdir(path.join(root, folder), {withFileTypes: true});
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const files = [];
    for (const entry of entries) {
      const file = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        files.push(...await NokeySync.filesIn(root, file));
      } else {
        files.push(file);
      }
    }
    return files;
  }

  /**
   * Whether a path is a file.
   *
   * :param file: The absolute path.
   * :return: False when nothing is there, or it is a folder.
   */
  static async isFile(file) {
    try {
      return (await stat(file)).isFile();
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") {
        return false;
      }
      throw error;
    }
  }

  /**
   * Whether a folder is another folder or inside it.
   *
   * :param outer: The absolute folder that may hold the other.
   * :param inner: The absolute folder that may be held.
   * :return: True when inner is outer or inside it.
   */
  static contains(outer, inner) {
    const relative = path.relative(outer, inner);
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
  }

  /**
   * A folder as the report names it: from the current folder when it is inside it.
   *
   * :param folder: The absolute folder.
   * :return: The name to print.
   */
  static shown(folder) {
    if (!NokeySync.contains(process.cwd(), folder)) {
      return folder;
    }
    return path.relative(process.cwd(), folder).split(path.sep).join("/") || ".";
  }

  /**
   * Read the command line.
   *
   * :param argv: The arguments after the script's name.
   * :return: {from, to, check}, with absolute folders.
   * :raises TypeError: On an unknown option, an argument that is not an option, or --from
   *   or --to without its folder.
   */
  static options(argv) {
    const {values} = parseArgs({
      args: argv,
      options: {
        check: {type: "boolean", default: false},
        from: {type: "string", default: NokeySync.FROM},
        to: {type: "string", default: NokeySync.TO},
      },
    });
    return {from: path.resolve(values.from), to: path.resolve(values.to), check: values.check};
  }

  /**
   * Run the command and print one line per difference, then a total.
   *
   * :param argv: The arguments after the script's name.
   * :return: The process exit code.
   */
  static async main(argv) {
    let options;
    try {
      options = NokeySync.options(argv);
    } catch (error) {
      console.error(`${error.message}\n${NokeySync.USAGE}`);
      return 2;
    }
    let differences;
    try {
      differences = await NokeySync.run(options);
    } catch (error) {
      console.error(`${options.check ? "Check" : "Sync"} failed: ${error.message}`);
      return 2;
    }
    const from = NokeySync.shown(options.from);
    const to = NokeySync.shown(options.to);
    if (differences.length === 0) {
      console.log(`OK: ${to} matches ${from}.`);
      return 0;
    }
    if (options.check) {
      const counts = {missing: 0, different: 0, extra: 0};
      for (const {file, kind} of differences) {
        console.log(`${kind.padEnd(10)}${file}`);
        counts[kind] += 1;
      }
      const kinds = Object.entries(counts).filter(([, count]) => count > 0).map(([kind, count]) => `${count} ${kind}`);
      const files = differences.length === 1 ? "1 file" : `${differences.length} files`;
      console.log(`FAILED: ${to} differs from ${from} in ${files} (${kinds.join(", ")}). Run without --check to update it.`);
      return 1;
    }
    let removed = 0;
    for (const {file, kind} of differences) {
      console.log(`${(kind === "extra" ? "removed" : "copied").padEnd(10)}${file}`);
      removed += kind === "extra" ? 1 : 0;
    }
    console.log(`OK: ${to} now matches ${from} (${differences.length - removed} copied, ${removed} removed).`);
    return 0;
  }

  /**
   * Whether Node runs this file as its main script, rather than a module importing it.
   *
   * :return: True for `node scripts/sync-nokey.mjs`.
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

if (NokeySync.isMain()) {
  process.exitCode = await NokeySync.main(process.argv.slice(2));
}
