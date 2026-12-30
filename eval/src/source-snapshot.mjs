// Identify the actual library bytes, including uncommitted changes, for eval reports.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export async function sourceSnapshot(root) {
  const base = path.join(root, "nokey");
  const files = [];
  async function walk(folder) {
    for (const entry of await readdir(folder, {withFileTypes: true})) {
      if (entry.name === "tests") continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(file);
    }
  }
  try { await walk(base); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  if (!files.length) return null;
  files.sort();
  const hash = createHash("sha256");
  for (const file of files) {
    const name = path.relative(base, file).split(path.sep).join("/");
    const bytes = await readFile(file);
    hash.update(JSON.stringify([name, bytes.length]) + "\n");
    hash.update(bytes);
  }
  return {sha256: hash.digest("hex"), files: files.length};
}


// Refuse stale demo/prepared copies instead of attributing their scores to newer source.
export async function verifySourceSnapshots(expected, servers) {
  if (!expected) return;
  for (const {id, folder} of servers) {
    const actual = await sourceSnapshot(folder);
    if (actual?.sha256 !== expected.sha256) {
      throw new Error(`NoKey source differs on ${id}. Run npm run sync and npm run eval:prepare before evaluating. Keep served files unchanged during the run.`);
    }
  }
}
